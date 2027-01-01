import { Message } from '../network/Types';
export interface VoiceSubmission { requestId: string; sessionId: string; }
export interface VoiceActivity { heard: boolean; lastSound: number; }
export function voiceActivity(previous: VoiceActivity, duration: number, decibels?: number): VoiceActivity {
  if (decibels !== undefined && Number.isFinite(decibels) && decibels > -40 && duration > 250) {
    return { heard: true, lastSound: duration };
  }
  return previous;
}
export function endVoiceTurn(activity: VoiceActivity, duration: number): boolean {
  return duration >= 60000 || (activity.heard && duration >= 1000 && duration - activity.lastSound >= 1200);
}
export function voiceReply(messages: Message[], submission: VoiceSubmission): string | null {
  const sent = messages.find((message: Message) => message.requestId === submission.requestId &&
    message.sessionId === submission.sessionId && message.role === 'user');
  if (!sent) return null;
  const start = sent.seq;
  const sessionId = sent.sessionId;
  let cut = Infinity;
  for (const message of messages) {
    if (message.sessionId === sessionId && message.role === 'user' && message.seq > start) cut = Math.min(cut, message.seq);
  }
  const replies = messages.filter((message: Message) => message.sessionId === sessionId &&
    message.seq > start && message.seq < cut && message.role === 'assistant' &&
    !message.pending && !message.interrupted && message.text.trim().length > 0);
  return replies.length > 0 ? replies.map((message: Message) => message.text).join('\n\n') : null;
}
export function speechText(value: string): string {
  return value.replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`#*_~>|]/g, '').trim();
}

// Voice input state machine (route A: record on phone, transcribe on host).
export type VoicePhase = 'idle' | 'recording' | 'transcribing' | 'error';
export interface VoiceState { phase: VoicePhase; message: string; }
export function voiceTransition(state: VoiceState, event: string, detail: string = ''): VoiceState {
  if (event === 'start' && (state.phase === 'idle' || state.phase === 'error')) {
    return { phase: 'recording', message: '正在录音，点按停止。音频只发送到你的电脑转写。' };
  }
  if (event === 'stop' && state.phase === 'recording') {
    return { phase: 'transcribing', message: '正在主机上转写…' };
  }
  if (event === 'done' && state.phase === 'transcribing') return { phase: 'idle', message: '' };
  if (event === 'cancel') return { phase: 'idle', message: '' };
  if (event === 'fail') return { phase: 'error', message: detail || '语音输入失败，请重试。' };
  return state;
}
export const MAX_VOICE_BYTES = 10 * 1024 * 1024;
export function transcribePayload(data: string, mediaType: string): { name: string; mediaType: string; data: string } {
  if (!data) throw new Error('录音为空，请重新录制。');
  // base64 expands bytes by ~4/3; reject before sending an oversized payload.
  if (data.length > Math.ceil(MAX_VOICE_BYTES * 4 / 3) + 4) {
    throw new Error('录音超过 10 MiB，请录制更短的消息。');
  }
  return { name: mediaType === 'audio/mp4' ? 'voice.m4a' : 'voice.webm', mediaType, data };
}
export function appendTranscript(draft: string, text: string): string {
  const clean = text.trim();
  if (!clean) return draft;
  if (!draft.trim()) return clean;
  return draft.replace(/\s+$/, '') + ' ' + clean;
}
export function voiceErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (/permission|denied|201|401/i.test(raw)) return '麦克风权限被拒绝，请在系统设置中允许后重试。';
  if (/transcribe|speech|not.*(found|support|available)|unknown endpoint/i.test(raw)) {
    return '主机未开通语音转写，请在电脑端启用并准备 Voice Input 后重试。';
  }
  if (/connect|offline|network|socket|timeout/i.test(raw)) return '连接已断开，录音未发送。恢复连接后请重新录制。';
  void raw;
  return '语音输入失败，请重试。';
}
