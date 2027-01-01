import { media } from '@kit.MediaKit';
import { textToSpeech } from '@kit.CoreSpeechKit';
import { abilityAccessCtrl, bundleManager, common, Permissions } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

// Native voice capture + local read-aloud for HarmonyOS (route A).
// Audio is recorded on the phone and sent only to the user's own host for
// transcription over the existing encrypted relay channel. Read-aloud is
// on-device Core Speech Kit synthesis. Native behaviour (permission prompt,
// recording quality, audible TTS) needs Mate 70 Pro device verification.
export interface VoiceRecording { data: string; mediaType: string; }

export async function requestMicrophone(context: common.UIAbilityContext): Promise<boolean> {
  const manager = abilityAccessCtrl.createAtManager();
  const permission: Permissions = 'ohos.permission.MICROPHONE';
  const tokenId = bundleManager.getBundleInfoForSelfSync(
    bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION).appInfo.accessTokenId;
  const status = await manager.checkAccessToken(tokenId, permission);
  if (status === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) return true;
  const result = await manager.requestPermissionsFromUser(context, [permission]);
  return result.authResults.length > 0 &&
    result.authResults[0] === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED;
}

export class VoiceRecorder {
  private recorder: media.AVRecorder | undefined = undefined;
  private filePath: string = '';
  private fd: number = -1;

  async start(context: common.UIAbilityContext): Promise<void> {
    if (this.recorder) throw new Error('正在录音。');
    this.filePath = context.cacheDir + '/voice-input.m4a';
    const file = fileIo.openSync(this.filePath,
      fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
    this.fd = file.fd;
    const recorder = await media.createAVRecorder();
    const profile: media.AVRecorderProfile = {
      audioBitrate: 48000,
      audioChannels: 1,
      audioCodec: media.CodecMimeType.AUDIO_AAC,
      audioSampleRate: 16000,
      fileFormat: media.ContainerFormatType.CFT_MPEG_4,
    };
    const config: media.AVRecorderConfig = {
      audioSourceType: media.AudioSourceType.AUDIO_SOURCE_TYPE_MIC,
      profile: profile,
      url: 'fd://' + this.fd,
    };
    await recorder.prepare(config);
    await recorder.start();
    this.recorder = recorder;
  }

  async stop(): Promise<VoiceRecording> {
    const recorder = this.recorder;
    if (!recorder) throw new Error('没有正在进行的录音。');
    this.recorder = undefined;
    try {
      await recorder.stop();
      await recorder.release();
    } finally {
      if (this.fd >= 0) { fileIo.closeSync(this.fd); this.fd = -1; }
    }
    const stat = fileIo.statSync(this.filePath);
    if (stat.size <= 0) { this.deleteFile(); throw new Error('录音为空，请重新录制。'); }
    if (stat.size > 10 * 1024 * 1024) {
      this.deleteFile();
      throw new Error('录音超过 10 MiB，请录制更短的消息。');
    }
    const buffer = new ArrayBuffer(stat.size);
    const file = fileIo.openSync(this.filePath, fileIo.OpenMode.READ_ONLY);
    try { fileIo.readSync(file.fd, buffer); } finally { fileIo.closeSync(file.fd); }
    const data = new util.Base64Helper().encodeToStringSync(new Uint8Array(buffer));
    this.deleteFile();
    return { data: data, mediaType: 'audio/mp4' };
  }

  async cancel(): Promise<void> {
    const recorder = this.recorder;
    this.recorder = undefined;
    if (recorder) {
      try { await recorder.stop(); } catch (e) { /* already stopped */ }
      try { await recorder.release(); } catch (e) { /* already released */ }
    }
    if (this.fd >= 0) { fileIo.closeSync(this.fd); this.fd = -1; }
    this.deleteFile();
  }

  private deleteFile(): void {
    if (this.filePath) {
      try { fileIo.unlinkSync(this.filePath); } catch (e) { /* already gone */ }
    }
  }
}

export class VoiceReader {
  private engine: textToSpeech.TextToSpeechEngine | undefined = undefined;
  private requestId: number = 0;
  speaking: boolean = false;

  async speak(text: string, chinese: boolean, onDone: () => void): Promise<void> {
    await this.stop();
    const id = ++this.requestId;
    const engine = await new Promise<textToSpeech.TextToSpeechEngine>((resolve, reject) => {
      // Core Speech Kit TTS is offline-only. Official API reference
      // (developer.huawei.com, textToSpeech CreateEngineParams):
      // "0为在线，目前不支持；1为离线，当前仅支持离线模式。"
      // Text never leaves the device for read-aloud.
      textToSpeech.createEngine({
        language: chinese ? 'zh-CN' : 'en-US',
        person: chinese ? 0 : 8,
        online: 1,
        extraParams: { name: 'ds-bot-tts' },
      }, (err, created) => {
        if (err) reject(new Error('此设备无法使用朗读功能。'));
        else resolve(created);
      });
    });
    if (this.requestId !== id) {
      try { engine.shutdown(); } catch (e) { /* already shut down */ }
      return;
    }
    this.engine = engine;
    this.speaking = true;
    engine.setListener({
      onStart: (requestId: string) => { void requestId; },
      onComplete: (requestId: string) => {
        void requestId;
        if (this.requestId === id) { this.speaking = false; onDone(); }
      },
      onStop: (requestId: string) => {
        void requestId;
        if (this.requestId === id) { this.speaking = false; onDone(); }
      },
      onError: (requestId: string, errorCode: number) => {
        void requestId; void errorCode;
        if (this.requestId === id) { this.speaking = false; onDone(); }
      },
    });
    engine.speak(text, {
      requestId: String(id),
      extraParams: { speed: 1, volume: 1, pitch: 1 },
    });
  }

  async stop(): Promise<void> {
    this.requestId++;
    this.speaking = false;
    const engine = this.engine;
    this.engine = undefined;
    if (engine) {
      try { engine.stop(); } catch (e) { /* not speaking */ }
      try { engine.shutdown(); } catch (e) { /* already shut down */ }
    }
  }
}
