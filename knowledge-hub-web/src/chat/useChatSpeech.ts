import { useEffect, useRef, type MutableRefObject } from 'react';
import { describeApiError } from '../services/apiError';
import { StreamedSpeech, speechText } from '../components/athena/streamedSpeech';
import { VoiceLiveSession } from '../components/athena/voiceLive';
import { MAX_VOICE_VOLUME } from '../components/athena/voiceVolume';
import { spokenReply } from '../services/voiceTranscript';

interface ChatSpeechOptions {
  /** The open hands-free conversation or dictation session, owned by the page. */
  voiceSessionRef: MutableRefObject<VoiceLiveSession | null>;
  voiceOutputOn: boolean;
  voiceVolume: number;
  setAthenaSpeaking: (speaking: boolean) => void;
  setVoiceError: (message: string | null) => void;
}

/**
 * Athena's spoken replies: the read-aloud session used when voice replies are on, and the reply spoken
 * sentence by sentence while it streams. Functions are recreated each render, like the page's own handlers.
 */
export function useChatSpeech({ voiceSessionRef, voiceOutputOn, voiceVolume, setAthenaSpeaking, setVoiceError }: ChatSpeechOptions) {
  /** Read-aloud session for typed messages while voice replies are on and no conversation is running. */
  const speakSessionRef = useRef<VoiceLiveSession | null>(null);
  /** The reply being spoken sentence by sentence while it streams. */
  const streamedSpeechRef = useRef<StreamedSpeech | null>(null);
  const speakStartRef = useRef<Promise<VoiceLiveSession> | null>(null);
  useEffect(() => {
    voiceSessionRef.current?.setVolume(voiceVolume / MAX_VOICE_VOLUME);
    speakSessionRef.current?.setVolume(voiceVolume / MAX_VOICE_VOLUME);
  }, [voiceVolume, voiceSessionRef]);
  useEffect(() => () => {
    voiceSessionRef.current?.close();
    speakSessionRef.current?.close();
  }, [voiceSessionRef]);

  function stopTts(): void {
    streamedSpeechRef.current?.silence();
    voiceSessionRef.current?.stopSpeaking();
    speakSessionRef.current?.stopSpeaking();
    setVoiceError(null);
  }

  function closeSpeakSession(): void {
    speakStartRef.current = null;
    const session = speakSessionRef.current;
    speakSessionRef.current = null;
    session?.close();
  }

  function speakSession(): Promise<VoiceLiveSession> {
    const open = speakSessionRef.current;
    if (open?.isOpen) return Promise.resolve(open);
    if (speakStartRef.current) return speakStartRef.current;
    const session = new VoiceLiveSession('speak', {
      onSpeakingChange: setAthenaSpeaking,
      onError: message => { setVoiceError(`Spoken reply stopped. The full reply is still available as text. ${message}`); },
      onClosed: () => {
        if (speakSessionRef.current === session) speakSessionRef.current = null;
        setAthenaSpeaking(false);
      },
    }, getVoiceVolumeFraction());
    const starting = session.start().then(() => {
      if (speakStartRef.current !== starting) { session.close(); throw new Error('Voice replies were turned off.'); }
      speakSessionRef.current = session;
      speakStartRef.current = null;
      return session;
    }, (error: unknown) => {
      if (speakStartRef.current === starting) speakStartRef.current = null;
      throw error;
    });
    speakStartRef.current = starting;
    return starting;
  }

  function getVoiceVolumeFraction(): number {
    return voiceVolume / MAX_VOICE_VOLUME;
  }

  /** Where Athena's spoken replies go: the open conversation, or the read-aloud session when voice replies are on. */
  function speechTarget(): Promise<VoiceLiveSession> | null {
    const conversation = voiceSessionRef.current;
    if (conversation?.mode === 'conversation' && conversation.isOpen) return Promise.resolve(conversation);
    if (!voiceOutputOn) return null;
    return speakSession();
  }

  function speaksReplies(): boolean {
    const conversation = voiceSessionRef.current;
    return (conversation?.mode === 'conversation' && conversation.isOpen) || voiceOutputOn;
  }

  /** Speaks the reply sentence by sentence as it streams, ready for `playReply` to finish. */
  function startStreamedSpeech(): StreamedSpeech {
    streamedSpeechRef.current?.cancel();
    const speech = new StreamedSpeech({
      speak: (text, id, pauseMs) => {
        void speechTarget()?.then(session => { session.speak(text, id, pauseMs); }).catch((error: unknown) => {
          setVoiceError(`Spoken reply stopped. The full reply is still available as text. ${describeApiError(error)}`);
        });
      },
      cancelFrom: (id) => {
        voiceSessionRef.current?.cancelFrom(id);
        speakSessionRef.current?.cancelFrom(id);
      },
      heard: (id) => Boolean(voiceSessionRef.current?.hasHeard(id) || speakSessionRef.current?.hasHeard(id)),
    });
    streamedSpeechRef.current = speech;
    return speech;
  }

  /** Stops the reply being spoken while it streams (the turn failed or was stopped). */
  function cancelStreamedSpeech(): void {
    streamedSpeechRef.current?.cancel();
    streamedSpeechRef.current = null;
  }

  /** Speaks Athena's finished reply in a conversation, or when voice replies are on; finishes any streamed speech. */
  function playReply(text: string, approvalsWaiting = 0): void {
    const note = spokenReply('', approvalsWaiting);
    const markdown = [text, note].filter(part => part.trim() !== '').join('\n\n');
    const streamed = streamedSpeechRef.current ?? (speaksReplies() && speechText(markdown) !== '' ? startStreamedSpeech() : null);
    streamedSpeechRef.current = null;
    streamed?.finish(markdown);
  }

  return {
    streamedSpeechRef, stopTts, closeSpeakSession, getVoiceVolumeFraction, speechTarget, speaksReplies,
    startStreamedSpeech, cancelStreamedSpeech, playReply,
  };
}
