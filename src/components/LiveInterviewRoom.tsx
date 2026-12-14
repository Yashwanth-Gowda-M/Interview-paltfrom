import { useEffect, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  MonitorUp,
  MonitorOff,
  Send,
  Clock,
  Maximize2,
  Minimize2,
  Play,
  SkipForward,
  CheckCircle2,
  MessageSquare,
  Code2,
  UserCheck,
  RefreshCw,
  LogOut,
  Plus,
  Award,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch, getInMemoryToken } from '../lib/api';
import type { AuthUser, NavSectionId } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

interface PublishedQuestion {
  id: string;
  source_question_id: string | null;
  module: string;
  topic: string;
  difficulty: string;
  question_type: string;
  max_marks: number;
  expected_duration_seconds: number;
  extended_seconds: number;
  is_mandatory: number;
  is_critical: number;
  status: string;
  published_at: string;
  timer_started_at: string | null;
  snapshot: {
    id: string;
    questionCode: string;
    title: string;
    description: string;
    expectedAnswer?: string;
    evaluationRubric?: string;
    codeSnippet?: string;
    codeLanguage?: string;
  };
}

interface RoomState {
  interviewId: string;
  interviewStatus: string;
  publishedQuestions: PublishedQuestion[];
  queue: Array<{
    id: string;
    question_id: string;
    title: string;
    module: string;
    topic: string;
    difficulty: string;
    question_type: string;
    max_marks: number;
    expected_duration_seconds: number;
  }>;
  answers: Array<{
    published_question_id: string;
    answer_text: string;
    code_content: string;
    code_language: string;
    is_final: number;
    updated_at: string;
  }>;
  codeSubmissions: Array<{
    id: string;
    published_question_id: string;
    language: string;
    code_content: string;
    created_at: string;
  }>;
  chatMessages: Array<{
    id: string;
    sender_id: string;
    sender_name: string;
    sender_role: string;
    message_text: string;
    created_at: string;
  }>;
}

interface PresencePeer {
  userId: string;
  displayName: string;
  roleCode: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

const CODE_LANGUAGES = ['yaml', 'json', 'shell', 'python', 'javascript', 'typescript', 'sql', 'dockerfile', 'hcl', 'plaintext'];

export function LiveInterviewRoom({
  user,
  toast,
  initialInterviewId,
  onNavigate,
}: {
  user: AuthUser;
  toast: ToastFn;
  initialInterviewId?: string;
  onNavigate: (section: NavSectionId, interviewId?: string) => void;
}) {
  const isCandidate = user.roleCode === 'CANDIDATE';

  const [interviews, setInterviews] = useState<Array<{ id: string; interview_code: string; title: string; status: string; candidate_name: string }>>([]);
  const [interviewId, setInterviewId] = useState(initialInterviewId || '');
  const [interviewDetail, setInterviewDetail] = useState<Record<string, unknown> | null>(null);
  const [meetingInfo, setMeetingInfo] = useState<{
    provider: string;
    livekitUrl: string | null;
    admissionStatus: string;
    participants: Array<{ participant_identity: string; display_name: string; role: string; admission_status: string }>;
  } | null>(null);

  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [activePqId, setActivePqId] = useState<string>('');
  const [wsConnected, setWsConnected] = useState(false);
  const [peersPresence, setPeersPresence] = useState<PresencePeer[]>([]);
  const [fullscreen, setFullscreen] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());

  // Media / WebRTC states
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [camEnabled, setCamEnabled] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState('');
  const [selectedAudioId, setSelectedAudioId] = useState('');
  const [remoteStreams, setRemoteStreams] = useState<Array<{ userId: string; stream: MediaStream }>>([]);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);

  // Candidate Answer & Monaco Editor state
  const [answerText, setAnswerText] = useState('');
  const [codeContent, setCodeContent] = useState('');
  const [codeLanguage, setCodeLanguage] = useState('yaml');
  const [savingAnswer, setSavingAnswer] = useState(false);

  // Interviewer Question Bank & Grading state
  const [rightTab, setRightTab] = useState<'deliver' | 'grade' | 'candidate' | 'chat'>(isCandidate ? 'chat' : 'deliver');
  const [bankFilter, setBankFilter] = useState({ search: '', module: '', difficulty: '' });
  const [bankQuestions, setBankQuestions] = useState<Array<Record<string, unknown>>>([]);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [customQ, setCustomQ] = useState({
    title: '',
    description: '',
    module: 'Kubernetes',
    topic: 'Troubleshooting',
    difficulty: 'Intermediate',
    questionType: 'Practical',
    expectedAnswer: '',
    evaluationRubric: '',
    maxMarks: 10,
  });

  const [evaluations, setEvaluations] = useState<Array<Record<string, unknown>>>([]);
  const [gradeForm, setGradeForm] = useState({
    outcomeType: 'Evaluated',
    awardedMarks: 8,
    technicalAccuracy: 8,
    conceptualUnderstanding: 8,
    problemSolving: 8,
    practicalKnowledge: 8,
    communication: 8,
    answerCompleteness: 8,
    strengths: '',
    weaknesses: '',
    improvementAreas: '',
    comments: '',
    modificationReason: '',
  });
  const [finalRec, setFinalRec] = useState({ recommendation: 'Hire', overallRemarks: '', lockScorecard: true });
  const [chatInput, setChatInput] = useState('');

  // Load accessible interviews list
  useEffect(() => {
    apiFetch<{ interviews: Array<{ id: string; interview_code: string; title: string; status: string; candidate_name: string }> }>(
      '/api/v1/interviews',
    )
      .then((r) => {
        setInterviews(r.data.interviews);
        if (!interviewId && r.data.interviews.length > 0) {
          const live = r.data.interviews.find((i) => i.status === 'In Progress' || i.status === 'Scheduled') || r.data.interviews[0];
          setInterviewId(live.id);
        }
      })
      .catch((err) => toast('error', 'Failed to load interviews', err.message));
  }, [user.organizationId]);

  useEffect(() => {
    if (initialInterviewId) setInterviewId(initialInterviewId);
  }, [initialInterviewId]);

  // 1-second timer tick for live question countdown
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const syncRoomState = async (ivId: string) => {
    const [detailRes, stateRes] = await Promise.all([
      apiFetch<{ interview: Record<string, unknown> }>(`/api/v1/interviews/${ivId}`),
      apiFetch<RoomState>(`/api/v1/question-delivery/${ivId}/state`),
    ]);
    setInterviewDetail(detailRes.data.interview);
    setRoomState(stateRes.data);

    const pqs = stateRes.data.publishedQuestions;
    if (pqs.length > 0) {
      setActivePqId((prev) => (prev && pqs.some((x) => x.id === prev) ? prev : pqs[pqs.length - 1].id));
    } else {
      setActivePqId('');
    }

    if (!isCandidate && user.permissions.includes('assessment:read')) {
      apiFetch<{ evaluations: Array<Record<string, unknown>> }>(`/api/v1/assessments/${ivId}`)
        .then((r) => setEvaluations(r.data.evaluations))
        .catch(() => {});
    }
  };

  // Connect Meeting Authorization + WebSocket Signaling
  useEffect(() => {
    if (!interviewId) return;
    let cancelled = false;

    const initRoom = async () => {
      try {
        const tokenRes = await apiFetch<NonNullable<typeof meetingInfo>>(`/api/v1/meetings/${interviewId}/token`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        if (cancelled) return;
        setMeetingInfo(tokenRes.data);
        await syncRoomState(interviewId);
      } catch (err) {
        if (!cancelled) toast('error', 'Room authorization failed', err instanceof Error ? err.message : undefined);
      }
    };
    initRoom();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const bearer = getInMemoryToken();
    const qs = new URLSearchParams({ interviewId });
    if (bearer) qs.set('token', bearer);

    const ws = new WebSocket(`${proto}//${window.location.host}/ws/interview?${qs.toString()}`);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!cancelled) setWsConnected(true);
    };
    ws.onclose = () => {
      if (!cancelled) setWsConnected(false);
    };
    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type: string;
          fromUserId?: string;
          payload?: Record<string, unknown>;
        };
        if (msg.type === 'presence:sync' && msg.payload) {
          setPeersPresence((msg.payload.participants as PresencePeer[]) || []);
        } else if (msg.type === 'question:published' || msg.type === 'question:status_changed' || msg.type === 'queue:updated') {
          await syncRoomState(interviewId);
        } else if (msg.type === 'answer:updated' && msg.payload) {
          const p = msg.payload as {
            publishedQuestionId: string;
            answerText: string;
            codeContent?: string;
            codeLanguage?: string;
            isFinal: boolean;
            updatedAt: string;
          };
          setRoomState((prev) => {
            if (!prev) return prev;
            const exists = prev.answers.some((a) => a.published_question_id === p.publishedQuestionId);
            const nextAns = {
              published_question_id: p.publishedQuestionId,
              answer_text: p.answerText,
              code_content: p.codeContent || '',
              code_language: p.codeLanguage || 'plaintext',
              is_final: p.isFinal ? 1 : 0,
              updated_at: p.updatedAt,
            };
            return {
              ...prev,
              answers: exists
                ? prev.answers.map((a) => (a.published_question_id === p.publishedQuestionId ? nextAns : a))
                : [...prev.answers, nextAns],
            };
          });
        } else if (msg.type === 'chat:message' && msg.payload) {
          const chatMsg = msg.payload as RoomState['chatMessages'][number];
          setRoomState((prev) =>
            prev && !prev.chatMessages.some((m) => m.id === chatMsg.id)
              ? { ...prev, chatMessages: [...prev.chatMessages, chatMsg] }
              : prev,
          );
        } else if (msg.type === 'waiting_room:admitted') {
          const tokenRes = await apiFetch<NonNullable<typeof meetingInfo>>(`/api/v1/meetings/${interviewId}/token`, {
            method: 'POST',
            body: JSON.stringify({}),
          });
          setMeetingInfo(tokenRes.data);
          toast('success', 'Admitted to interview room');
        } else if (msg.type === 'rtc:peer_joined' && msg.payload?.userId) {
          const targetId = String(msg.payload.userId);
          if (targetId !== user.userId && localStreamRef.current) {
            await initiatePeerOffer(targetId);
          }
        } else if (msg.type === 'rtc:offer' && msg.fromUserId && msg.payload) {
          await handleRemoteOffer(msg.fromUserId, msg.payload as unknown as RTCSessionDescriptionInit);
        } else if (msg.type === 'rtc:answer' && msg.fromUserId && msg.payload) {
          const pc = pcsRef.current.get(msg.fromUserId);
          if (pc) await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as unknown as RTCSessionDescriptionInit));
        } else if (msg.type === 'rtc:ice-candidate' && msg.fromUserId && msg.payload) {
          const pc = pcsRef.current.get(msg.fromUserId);
          if (pc) await pc.addIceCandidate(new RTCIceCandidate(msg.payload as unknown as RTCIceCandidateInit)).catch(() => {});
        } else if (msg.type === 'rtc:peer_left' && msg.payload?.userId) {
          const uid = String(msg.payload.userId);
          pcsRef.current.get(uid)?.close();
          pcsRef.current.delete(uid);
          setRemoteStreams((prev) => prev.filter((s) => s.userId !== uid));
        }
      } catch {
        // ignore invalid WS frames
      }
    };

    return () => {
      cancelled = true;
      ws.close();
      pcsRef.current.forEach((pc) => pc.close());
      pcsRef.current.clear();
      setRemoteStreams([]);
    };
  }, [interviewId]);

  // Clean up local media on unmount
  useEffect(() => {
    return () => {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Load Interviewer Question Bank slice
  useEffect(() => {
    if (isCandidate || !user.permissions.includes('question:read')) return;
    const qs = new URLSearchParams({ pageSize: '12' });
    if (bankFilter.search) qs.set('search', bankFilter.search);
    if (bankFilter.module) qs.set('module', bankFilter.module);
    if (bankFilter.difficulty) qs.set('difficulty', bankFilter.difficulty);
    apiFetch<{ questions: Array<Record<string, unknown>> }>(`/api/v1/questions?${qs.toString()}`)
      .then((r) => setBankQuestions(r.data.questions))
      .catch(() => {});
  }, [bankFilter, isCandidate, user.organizationId]);

  // Sync candidate editor & interviewer grading form when active published question changes
  const activePq = roomState?.publishedQuestions.find((q) => q.id === activePqId) || null;
  const activeAnswer = roomState?.answers.find((a) => a.published_question_id === activePqId);
  const existingMyEval = evaluations.find(
    (e) => e.published_question_id === activePqId && e.interviewer_id === user.userId,
  );

  useEffect(() => {
    if (!activePq) return;
    setAnswerText(activeAnswer?.answer_text || '');
    setCodeContent(activeAnswer?.code_content || activePq.snapshot.codeSnippet || '');
    setCodeLanguage(activeAnswer?.code_language || activePq.snapshot.codeLanguage || 'yaml');

    if (existingMyEval) {
      setGradeForm({
        outcomeType: String(existingMyEval.outcome_type || 'Evaluated'),
        awardedMarks: Number(existingMyEval.awarded_marks ?? 0),
        technicalAccuracy: Number(existingMyEval.technical_accuracy ?? 8),
        conceptualUnderstanding: Number(existingMyEval.conceptual_understanding ?? 8),
        problemSolving: Number(existingMyEval.problem_solving ?? 8),
        practicalKnowledge: Number(existingMyEval.practical_knowledge ?? 8),
        communication: Number(existingMyEval.communication ?? 8),
        answerCompleteness: Number(existingMyEval.answer_completeness ?? 8),
        strengths: String(existingMyEval.strengths || ''),
        weaknesses: String(existingMyEval.weaknesses || ''),
        improvementAreas: String(existingMyEval.improvement_areas || ''),
        comments: String(existingMyEval.comments || ''),
        modificationReason: '',
      });
    } else {
      setGradeForm((prev) => ({
        ...prev,
        outcomeType: 'Evaluated',
        awardedMarks: Math.round(activePq.max_marks * 0.8),
        strengths: '',
        weaknesses: '',
        improvementAreas: '',
        comments: '',
      }));
    }
  }, [activePqId]);

  // WebRTC Helpers
  function createPeerConnection(remoteUserId: string): RTCPeerConnection {
    const existing = pcsRef.current.get(remoteUserId);
    if (existing) return existing;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => pc.addTrack(track, localStreamRef.current!));
    }
    pc.onicecandidate = (e) => {
      if (e.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'rtc:ice-candidate',
            toUserId: remoteUserId,
            payload: e.candidate.toJSON(),
          }),
        );
      }
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (!stream) return;
      setRemoteStreams((prev) => {
        const filtered = prev.filter((s) => s.userId !== remoteUserId);
        return [...filtered, { userId: remoteUserId, stream }];
      });
    };
    pcsRef.current.set(remoteUserId, pc);
    return pc;
  }

  async function initiatePeerOffer(remoteUserId: string) {
    const pc = createPeerConnection(remoteUserId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsRef.current?.send(JSON.stringify({ type: 'rtc:offer', toUserId: remoteUserId, payload: offer }));
  }

  async function handleRemoteOffer(remoteUserId: string, offer: RTCSessionDescriptionInit) {
    const pc = createPeerConnection(remoteUserId);
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    wsRef.current?.send(JSON.stringify({ type: 'rtc:answer', toUserId: remoteUserId, payload: answer }));
  }

  async function startCameraAndMic(videoId?: string, audioId?: string) {
    setMediaError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError('Browser WebRTC media devices API is unavailable in this context.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoId ? { deviceId: { exact: videoId } } : true,
        audio: audioId ? { deviceId: { exact: audioId } } : true,
      });
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      setCamEnabled(true);
      setMicEnabled(true);

      const devs = await navigator.mediaDevices.enumerateDevices();
      setVideoDevices(devs.filter((d) => d.kind === 'videoinput'));
      setAudioDevices(devs.filter((d) => d.kind === 'audioinput'));

      wsRef.current?.send(
        JSON.stringify({
          type: 'media:state',
          payload: { audioEnabled: true, videoEnabled: true, screenSharing },
        }),
      );

      for (const peer of peersPresence) {
        if (peer.userId !== user.userId) {
          await initiatePeerOffer(peer.userId);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Camera or microphone access denied.';
      setMediaError(`Media access unavailable: ${msg}`);
    }
  }

  function toggleAudio() {
    if (!localStreamRef.current) {
      void startCameraAndMic();
      return;
    }
    const next = !micEnabled;
    localStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setMicEnabled(next);
    wsRef.current?.send(JSON.stringify({ type: 'media:state', payload: { audioEnabled: next, videoEnabled: camEnabled, screenSharing } }));
  }

  function toggleVideo() {
    if (!localStreamRef.current) {
      void startCameraAndMic();
      return;
    }
    const next = !camEnabled;
    localStreamRef.current.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setCamEnabled(next);
    wsRef.current?.send(JSON.stringify({ type: 'media:state', payload: { audioEnabled: micEnabled, videoEnabled: next, screenSharing } }));
  }

  async function toggleScreenShare() {
    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenSharing(false);
      if (localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      wsRef.current?.send(JSON.stringify({ type: 'media:state', payload: { audioEnabled: micEnabled, videoEnabled: camEnabled, screenSharing: false } }));
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMediaError('Screen sharing (getDisplayMedia) is not supported in this browser.');
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      screenStreamRef.current = displayStream;
      setScreenSharing(true);
      if (localVideoRef.current) localVideoRef.current.srcObject = displayStream;
      const screenTrack = displayStream.getVideoTracks()[0];
      screenTrack.onended = () => {
        setScreenSharing(false);
        if (localVideoRef.current && localStreamRef.current) localVideoRef.current.srcObject = localStreamRef.current;
      };
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(screenTrack);
      }
      wsRef.current?.send(JSON.stringify({ type: 'media:state', payload: { audioEnabled: micEnabled, videoEnabled: camEnabled, screenSharing: true } }));
    } catch (err) {
      toast('info', 'Screen share cancelled', err instanceof Error ? err.message : undefined);
    }
  }

  // Question Delivery & Assessment Actions
  async function publishQuestion(questionId: string, mode: 'publish_now' | 'queue') {
    try {
      await apiFetch(`/api/v1/question-delivery/${interviewId}/publish`, {
        method: 'POST',
        body: JSON.stringify({ questionId, mode }),
      });
      toast('success', mode === 'publish_now' ? 'Question published to candidate' : 'Added to interview queue');
      await syncRoomState(interviewId);
    } catch (err) {
      toast('error', 'Failed to deliver question', err instanceof Error ? err.message : undefined);
    }
  }

  async function publishCustom(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/v1/question-delivery/${interviewId}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'publish_now',
          parentPublishedId: activePqId || undefined,
          customQuestion: {
            ...customQ,
            maxMarks: Number(customQ.maxMarks),
            expectedDurationSeconds: 300,
          },
        }),
      });
      toast('success', 'Follow-up question published live');
      setShowCustomModal(false);
      await syncRoomState(interviewId);
    } catch (err) {
      toast('error', 'Failed to publish follow-up', err instanceof Error ? err.message : undefined);
    }
  }

  async function publishNextFromQueue() {
    try {
      await apiFetch(`/api/v1/question-delivery/${interviewId}/publish-next`, { method: 'POST' });
      toast('success', 'Next queued question published');
      await syncRoomState(interviewId);
    } catch (err) {
      toast('error', 'Queue error', err instanceof Error ? err.message : undefined);
    }
  }

  async function updatePqStatus(pqId: string, status: string, extendSeconds?: number) {
    try {
      await apiFetch(`/api/v1/question-delivery/${interviewId}/published/${pqId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, extendSeconds }),
      });
      await syncRoomState(interviewId);
    } catch (err) {
      toast('error', 'Status update failed', err instanceof Error ? err.message : undefined);
    }
  }

  async function submitCandidateResponse(isFinal: boolean) {
    if (!activePq) return;
    setSavingAnswer(true);
    try {
      await apiFetch(`/api/v1/question-delivery/${interviewId}/answer`, {
        method: 'POST',
        body: JSON.stringify({
          publishedQuestionId: activePq.id,
          answerText: answerText || '(Code response submitted)',
          codeContent,
          codeLanguage,
          isFinal,
        }),
      });
      toast('success', isFinal ? 'Answer submitted' : 'Draft saved to room');
      await syncRoomState(interviewId);
    } catch (err) {
      toast('error', 'Submission failed', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingAnswer(false);
    }
  }

  async function saveQuestionGrade(e: React.FormEvent) {
    e.preventDefault();
    if (!activePq) return;
    try {
      await apiFetch(`/api/v1/assessments/${interviewId}/grade`, {
        method: 'POST',
        body: JSON.stringify({
          publishedQuestionId: activePq.id,
          ...gradeForm,
          awardedMarks: Number(gradeForm.awardedMarks),
          isDraft: false,
        }),
      });
      toast('success', 'Question evaluation saved');
      await syncRoomState(interviewId);
    } catch (err) {
      toast('error', 'Grading validation error', err instanceof Error ? err.message : undefined);
    }
  }

  async function submitFinalScorecard() {
    try {
      await apiFetch(`/api/v1/assessments/${interviewId}/submit-scorecard`, {
        method: 'POST',
        body: JSON.stringify(finalRec),
      });
      await apiFetch(`/api/v1/interviews/${interviewId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'Completed', reason: 'Interviewer submitted final scorecard' }),
      });
      const evalRun = await apiFetch<{ result: { eligibilityStatus: string; weightedPercentage: number } }>(
        `/api/v1/evaluations/${interviewId}/run`,
        { method: 'POST', body: JSON.stringify({}) },
      ).catch(() => null);
      toast(
        'success',
        'Interview completed & scorecard locked',
        evalRun ? `Automated Eligibility: ${evalRun.data.result.eligibilityStatus} (${evalRun.data.result.weightedPercentage}%)` : undefined,
      );
      await syncRoomState(interviewId);
    } catch (err) {
      toast('error', 'Final scorecard failed', err instanceof Error ? err.message : undefined);
    }
  }

  async function admitParticipant(participantIdentity: string, action: 'admitted' | 'rejected') {
    await apiFetch(`/api/v1/meetings/${interviewId}/admit`, {
      method: 'POST',
      body: JSON.stringify({ participantIdentity, action }),
    });
    wsRef.current?.send(JSON.stringify({ type: 'waiting_room:admitted', payload: { participantIdentity, action } }));
    const tokenRes = await apiFetch<NonNullable<typeof meetingInfo>>(`/api/v1/meetings/${interviewId}/token`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    setMeetingInfo(tokenRes.data);
  }

  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatInput.trim() || !interviewId) return;
    await apiFetch(`/api/v1/question-delivery/${interviewId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message: chatInput }),
    });
    setChatInput('');
  }

  // Compute active question countdown
  const timerRemainingSec = activePq
    ? Math.max(
        0,
        activePq.expected_duration_seconds +
          activePq.extended_seconds -
          Math.floor((nowMs - new Date(activePq.timer_started_at || activePq.published_at).getTime()) / 1000),
      )
    : 0;
  const formatClock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  if (!interviewId) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
        <Video className="w-8 h-8 text-blue-700 dark:text-blue-400 mx-auto" />
        <h2 className="text-lg font-bold">No Active Interviews Available</h2>
        <p className="text-sm text-slate-500">Schedule an interview from the Interviews console to open a Live Interview Room.</p>
      </div>
    );
  }

  // Candidate waiting room lock screen if waiting room is pending admission
  const isWaitingCandidate = isCandidate && meetingInfo?.admissionStatus === 'waiting';
  const waitingPeers = meetingInfo?.participants.filter((p) => p.admission_status === 'waiting') || [];

  return (
    <div className={fullscreen ? 'fixed inset-0 z-50 bg-slate-100 dark:bg-slate-950 p-4 overflow-y-auto space-y-4' : 'space-y-4'}>
      {/* Room Header Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <select
            value={interviewId}
            onChange={(e) => setInterviewId(e.target.value)}
            className="px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
          >
            {interviews.map((iv) => (
              <option key={iv.id} value={iv.id}>
                {iv.interview_code} — {iv.candidate_name} ({iv.status})
              </option>
            ))}
          </select>
          <span className="text-xs font-mono text-slate-500">
            {String(interviewDetail?.round_name || 'Live Session')} · {wsConnected ? 'Real-Time Synced' : 'Reconnecting'}
          </span>
          {meetingInfo && (
            <span className="text-xs font-mono text-slate-500">
              Media: {meetingInfo.provider === 'livekit' ? 'LiveKit SFU' : 'WebRTC P2P'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => syncRoomState(interviewId)}
            className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Sync
          </button>
          <button
            onClick={() => setFullscreen(!fullscreen)}
            className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </button>
          {!isCandidate && (
            <button
              onClick={() => onNavigate('scorecards', interviewId)}
              className="px-3 py-1.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Scorecard
            </button>
          )}
        </div>
      </div>

      {/* Waiting Room Notification Bar */}
      {!isCandidate && waitingPeers.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl px-5 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <UserCheck className="w-4 h-4" />
            <span>Candidate waiting in lobby: {waitingPeers.map((w) => w.display_name).join(', ')}</span>
          </div>
          <div className="flex gap-2">
            {waitingPeers.map((w) => (
              <button
                key={w.participant_identity}
                onClick={() => admitParticipant(w.participant_identity, 'admitted')}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Admit {w.display_name}
              </button>
            ))}
          </div>
        </div>
      )}

      {isWaitingCandidate ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-4">
          <Clock className="w-10 h-10 text-blue-700 dark:text-blue-400 mx-auto" />
          <h2 className="text-xl font-bold">You are in the Interview Waiting Room</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Please verify your camera and microphone below. Your interviewer will admit you into the live room shortly.
          </p>
          <button
            onClick={() => startCameraAndMic()}
            className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
          >
            Test Camera &amp; Microphone
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left Column: Real WebRTC Video + Screen Share + Controls (3 cols) */}
          <div className="xl:col-span-3 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">Video &amp; Audio Conference</h2>
                <span className="text-xs font-mono text-slate-400">{peersPresence.length} connected</span>
              </div>

              {mediaError && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{mediaError}</span>
                </div>
              )}

              {/* Local Video Tile */}
              <div className="relative aspect-video bg-slate-950 rounded-lg overflow-hidden">
                <video ref={localVideoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
                {!camEnabled && !screenSharing && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 text-xs gap-2">
                    <VideoOff className="w-6 h-6" />
                    <span>Camera Off ({user.fullName})</span>
                  </div>
                )}
                <div className="absolute bottom-2 left-2 px-2 py-0.5 bg-black/70 text-white text-[11px] font-mono rounded">
                  You · {screenSharing ? 'Screen' : camEnabled ? 'Live' : 'Muted'}
                </div>
              </div>

              {/* Remote Peer Video Tiles */}
              {remoteStreams.map((rs) => (
                <RemoteVideoTile key={rs.userId} stream={rs.stream} peers={peersPresence} userId={rs.userId} />
              ))}

              {/* Media Controls */}
              <div className="grid grid-cols-4 gap-2">
                <button
                  onClick={camEnabled ? toggleVideo : () => startCameraAndMic(selectedVideoId, selectedAudioId)}
                  className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                    camEnabled ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900' : 'border border-slate-300 dark:border-slate-700'
                  }`}
                  title="Toggle Camera"
                >
                  {camEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                </button>
                <button
                  onClick={toggleAudio}
                  className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                    micEnabled ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900' : 'border border-slate-300 dark:border-slate-700'
                  }`}
                  title="Toggle Microphone"
                >
                  {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                </button>
                <button
                  onClick={toggleScreenShare}
                  className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                    screenSharing ? 'bg-blue-700 text-white' : 'border border-slate-300 dark:border-slate-700'
                  }`}
                  title="Share Screen / Window / Tab"
                >
                  {screenSharing ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4" />}
                </button>
                <button
                  onClick={() => startCameraAndMic(selectedVideoId, selectedAudioId)}
                  className="py-2 rounded-lg text-xs font-semibold bg-blue-700 text-white cursor-pointer"
                >
                  Join AV
                </button>
              </div>

              {/* Device selectors when enumerated */}
              {(videoDevices.length > 0 || audioDevices.length > 0) && (
                <div className="space-y-1.5 pt-1">
                  {videoDevices.length > 0 && (
                    <select
                      value={selectedVideoId}
                      onChange={(e) => {
                        setSelectedVideoId(e.target.value);
                        void startCameraAndMic(e.target.value, selectedAudioId);
                      }}
                      className="w-full px-2 py-1 text-[11px] border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                    >
                      {videoDevices.map((d, idx) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          Camera: {d.label || `Camera ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  )}
                  {audioDevices.length > 0 && (
                    <select
                      value={selectedAudioId}
                      onChange={(e) => {
                        setSelectedAudioId(e.target.value);
                        void startCameraAndMic(selectedVideoId, e.target.value);
                      }}
                      className="w-full px-2 py-1 text-[11px] border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                    >
                      {audioDevices.map((d, idx) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          Mic: {d.label || `Mic ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {/* Connected Participants List */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">Participants</div>
                {peersPresence.map((p) => (
                  <div key={p.userId} className="flex items-center justify-between text-xs">
                    <span className="font-medium truncate">{p.displayName}</span>
                    <span className="font-mono text-[11px] text-slate-500">{p.roleCode.replace(/_/g, ' ')}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Center Column: Active Published Question + Monaco Code Editor / Live Answer Stream (5 cols) */}
          <div className="xl:col-span-5 space-y-4">
            {/* Published Questions Strip */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Live Question Timeline ({roomState?.publishedQuestions.length || 0})
                </span>
                {activePq && (
                  <div className="flex items-center gap-2 font-mono text-xs font-bold text-blue-700 dark:text-blue-400">
                    <Clock className="w-3.5 h-3.5" />
                    <span className="tabular-nums">{formatClock(timerRemainingSec)}</span>
                    {!isCandidate && (
                      <button
                        onClick={() => updatePqStatus(activePq.id, activePq.status, 120)}
                        className="px-2 py-0.5 border border-slate-300 dark:border-slate-700 rounded text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        +2m
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {roomState?.publishedQuestions.map((pq, idx) => (
                  <button
                    key={pq.id}
                    onClick={() => setActivePqId(pq.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
                      pq.id === activePqId
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Q{idx + 1} · {pq.module} ({pq.status})
                  </button>
                ))}
              </div>
            </div>

            {activePq ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-slate-500">
                      {activePq.snapshot.questionCode} · {activePq.module} · {activePq.topic} · {activePq.difficulty} · {activePq.max_marks} marks
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">{activePq.snapshot.title}</h2>
                  </div>
                  {isCandidate ? (
                    <button
                      onClick={() => updatePqStatus(activePq.id, 'Acknowledged')}
                      className="px-3 py-1.5 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 text-xs font-semibold rounded-lg shrink-0 cursor-pointer"
                    >
                      Acknowledge
                    </button>
                  ) : (
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        onClick={() => updatePqStatus(activePq.id, 'Skipped')}
                        className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded cursor-pointer"
                      >
                        Skip
                      </button>
                      <button
                        onClick={() => updatePqStatus(activePq.id, 'Withdrawn')}
                        className="px-2.5 py-1 border border-red-300 text-red-700 dark:text-red-400 text-xs font-semibold rounded cursor-pointer"
                      >
                        Withdraw
                      </button>
                    </div>
                  )}
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {activePq.snapshot.description}
                </p>

                {/* Interviewer-Only Expected Answer & Rubric (NEVER returned to Candidate by API) */}
                {!isCandidate && activePq.snapshot.expectedAnswer && (
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="font-bold text-slate-800 dark:text-slate-200">Interviewer Expected Answer &amp; Rubric</div>
                    <div className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{activePq.snapshot.expectedAnswer}</div>
                    {activePq.snapshot.evaluationRubric && (
                      <div className="text-slate-500 pt-1 border-t border-slate-200 dark:border-slate-800">
                        Rubric: {activePq.snapshot.evaluationRubric}
                      </div>
                    )}
                  </div>
                )}

                {/* Code Editor & Written Answer Workspace */}
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-bold">
                      <Code2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                      <span>{isCandidate ? 'Code & Solution Editor' : 'Live Candidate Code & Answer Stream'}</span>
                    </div>
                    <select
                      disabled={!isCandidate}
                      value={codeLanguage}
                      onChange={(e) => setCodeLanguage(e.target.value)}
                      className="px-2.5 py-1 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                    >
                      {CODE_LANGUAGES.map((l) => (
                        <option key={l} value={l}>{l}</option>
                      ))}
                    </select>
                  </div>

                  <div className="h-56 border border-slate-300 dark:border-slate-700 rounded-lg overflow-hidden">
                    <Editor
                      height="100%"
                      language={codeLanguage}
                      theme="vs-dark"
                      value={isCandidate ? codeContent : activeAnswer?.code_content || activePq.snapshot.codeSnippet || ''}
                      onChange={(val) => {
                        if (isCandidate) setCodeContent(val || '');
                      }}
                      options={{
                        readOnly: !isCandidate,
                        minimap: { enabled: false },
                        fontSize: 13,
                        scrollBeyondLastLine: false,
                      }}
                    />
                  </div>

                  {isCandidate ? (
                    <>
                      <textarea
                        rows={3}
                        placeholder="Type your written explanation, debugging steps, or architectural rationale..."
                        value={answerText}
                        onChange={(e) => setAnswerText(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          disabled={savingAnswer}
                          onClick={() => submitCandidateResponse(false)}
                          className="px-3.5 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          Save Draft
                        </button>
                        <button
                          disabled={savingAnswer}
                          onClick={() => submitCandidateResponse(true)}
                          className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Submit Final Answer
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                      <div className="font-semibold text-slate-500 mb-1">Candidate Written Response</div>
                      <div className="text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                        {activeAnswer?.answer_text || 'Awaiting candidate submission...'}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
                {isCandidate
                  ? 'Waiting for the interviewer to publish the next question.'
                  : 'Select or publish a question from the right-hand delivery panel to begin.'}
              </div>
            )}
          </div>

          {/* Right Column: Interviewer Controls / Assessment Grading / Chat (4 cols) */}
          <div className="xl:col-span-4 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="flex border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
                {!isCandidate && (
                  <>
                    <button
                      onClick={() => setRightTab('deliver')}
                      className={`flex-1 py-3 cursor-pointer ${rightTab === 'deliver' ? 'text-blue-700 dark:text-blue-400 border-b-2 border-blue-700' : 'text-slate-500'}`}
                    >
                      Question Bank
                    </button>
                    <button
                      onClick={() => setRightTab('grade')}
                      className={`flex-1 py-3 cursor-pointer ${rightTab === 'grade' ? 'text-blue-700 dark:text-blue-400 border-b-2 border-blue-700' : 'text-slate-500'}`}
                    >
                      Grade &amp; Rubric
                    </button>
                    <button
                      onClick={() => setRightTab('candidate')}
                      className={`flex-1 py-3 cursor-pointer ${rightTab === 'candidate' ? 'text-blue-700 dark:text-blue-400 border-b-2 border-blue-700' : 'text-slate-500'}`}
                    >
                      Candidate
                    </button>
                  </>
                )}
                <button
                  onClick={() => setRightTab('chat')}
                  className={`flex-1 py-3 inline-flex items-center justify-center gap-1 cursor-pointer ${
                    rightTab === 'chat' ? 'text-blue-700 dark:text-blue-400 border-b-2 border-blue-700' : 'text-slate-500'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" /> Chat ({roomState?.chatMessages.length || 0})
                </button>
              </div>

              {/* TAB 1: QUESTION BANK DELIVERY & QUEUE */}
              {!isCandidate && rightTab === 'deliver' && (
                <div className="p-4 space-y-4 max-h-[680px] overflow-y-auto">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={() => setShowCustomModal(true)}
                      className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Follow-up / Custom
                    </button>
                    {(roomState?.queue.length || 0) > 0 && (
                      <button
                        onClick={publishNextFromQueue}
                        className="px-3 py-1.5 bg-blue-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      >
                        <SkipForward className="w-3.5 h-3.5" /> Publish Next ({roomState?.queue.length})
                      </button>
                    )}
                  </div>

                  {/* Queue Preview */}
                  {(roomState?.queue.length || 0) > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Queued Questions</div>
                      {roomState?.queue.map((q) => (
                        <div key={q.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{q.title}</div>
                            <div className="text-slate-500">{q.module} · {q.difficulty} · {q.max_marks}m</div>
                          </div>
                          <button
                            onClick={() => publishQuestion(q.question_id, 'publish_now')}
                            className="px-2.5 py-1 bg-blue-700 text-white rounded text-[11px] font-semibold shrink-0 cursor-pointer"
                          >
                            Publish
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Quick Question Bank Search */}
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Search Question Bank</div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        placeholder="Keyword..."
                        value={bankFilter.search}
                        onChange={(e) => setBankFilter({ ...bankFilter, search: e.target.value })}
                        className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                      <input
                        placeholder="Module (e.g. Kubernetes)"
                        value={bankFilter.module}
                        onChange={(e) => setBankFilter({ ...bankFilter, module: e.target.value })}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                      <select
                        value={bankFilter.difficulty}
                        onChange={(e) => setBankFilter({ ...bankFilter, difficulty: e.target.value })}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      >
                        <option value="">All Levels</option>
                        <option value="Beginner">Beginner</option>
                        <option value="Intermediate">Intermediate</option>
                        <option value="Advanced">Advanced</option>
                        <option value="Expert">Expert</option>
                      </select>
                    </div>

                    <div className="space-y-2 pt-1">
                      {bankQuestions.map((q) => (
                        <div key={String(q.id)} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{String(q.title)}</div>
                          <div className="text-slate-500">
                            {String(q.module)} · {String(q.topic)} · {String(q.difficulty)} · {String(q.max_marks)} marks
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => publishQuestion(String(q.id), 'publish_now')}
                              className="px-2.5 py-1 bg-blue-700 text-white rounded font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Play className="w-3 h-3" /> Publish Now
                            </button>
                            <button
                              onClick={() => publishQuestion(String(q.id), 'queue')}
                              className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded font-semibold cursor-pointer"
                            >
                              + Queue
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: QUESTION-WISE RUBRIC GRADING */}
              {!isCandidate && rightTab === 'grade' && (
                <div className="p-4 space-y-4 max-h-[680px] overflow-y-auto">
                  {activePq ? (
                    <form onSubmit={saveQuestionGrade} className="space-y-3 text-xs">
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        Grading: {activePq.snapshot.title} (Max {activePq.max_marks} marks)
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="font-semibold text-slate-500">Outcome</label>
                          <select
                            value={gradeForm.outcomeType}
                            onChange={(e) => setGradeForm({ ...gradeForm, outcomeType: e.target.value })}
                            className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                          >
                            <option value="Evaluated">Evaluated</option>
                            <option value="Partially Answered">Partially Answered</option>
                            <option value="Skipped">Skipped</option>
                            <option value="Timed Out">Timed Out</option>
                            <option value="Withdrawn">Withdrawn</option>
                          </select>
                        </div>
                        <div>
                          <label className="font-semibold text-slate-500">Awarded Marks (0–{activePq.max_marks})</label>
                          <input
                            type="number"
                            min={0}
                            max={activePq.max_marks}
                            step={0.5}
                            value={gradeForm.awardedMarks}
                            onChange={(e) => setGradeForm({ ...gradeForm, awardedMarks: Number(e.target.value) })}
                            className="w-full px-2.5 py-1.5 font-mono font-bold border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            ['technicalAccuracy', 'Technical Accuracy'],
                            ['conceptualUnderstanding', 'Conceptual Depth'],
                            ['problemSolving', 'Problem Solving'],
                            ['practicalKnowledge', 'Practical Skills'],
                            ['communication', 'Communication'],
                            ['answerCompleteness', 'Completeness'],
                          ] as const
                        ).map(([key, label]) => (
                          <div key={key}>
                            <div className="flex justify-between text-[11px] text-slate-500">
                              <span>{label}</span>
                              <span className="font-mono">{gradeForm[key]}/10</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={10}
                              step={1}
                              value={gradeForm[key]}
                              onChange={(e) => setGradeForm({ ...gradeForm, [key]: Number(e.target.value) })}
                              className="w-full accent-blue-700"
                            />
                          </div>
                        ))}
                      </div>

                      <input
                        placeholder="Strengths observed..."
                        value={gradeForm.strengths}
                        onChange={(e) => setGradeForm({ ...gradeForm, strengths: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                      <input
                        placeholder="Weaknesses / gaps..."
                        value={gradeForm.weaknesses}
                        onChange={(e) => setGradeForm({ ...gradeForm, weaknesses: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                      <textarea
                        rows={2}
                        placeholder="Detailed evaluator comments..."
                        value={gradeForm.comments}
                        onChange={(e) => setGradeForm({ ...gradeForm, comments: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />

                      <button type="submit" className="w-full py-2 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-lg cursor-pointer">
                        Save Question Grade
                      </button>
                    </form>
                  ) : (
                    <p className="text-xs text-slate-500">Publish and select a question first to enter rubric grades.</p>
                  )}

                  {/* Submit Final Scorecard & End Interview */}
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                    <div className="font-bold flex items-center gap-1.5">
                      <Award className="w-4 h-4 text-emerald-600" /> Submit Final Panel Scorecard
                    </div>
                    <select
                      value={finalRec.recommendation}
                      onChange={(e) => setFinalRec({ ...finalRec, recommendation: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    >
                      <option value="Strong Hire">Strong Hire</option>
                      <option value="Hire">Hire</option>
                      <option value="Hold">Hold</option>
                      <option value="No Hire">No Hire</option>
                    </select>
                    <textarea
                      rows={2}
                      placeholder="Overall panel remarks..."
                      value={finalRec.overallRemarks}
                      onChange={(e) => setFinalRec({ ...finalRec, overallRemarks: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={submitFinalScorecard}
                      className="w-full py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg cursor-pointer"
                    >
                      Lock Scorecard &amp; Run Selection Engine
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 3: CANDIDATE DOSSIER */}
              {!isCandidate && rightTab === 'candidate' && interviewDetail && (
                <div className="p-4 space-y-3 text-xs">
                  <div>
                    <div className="text-sm font-bold">{String(interviewDetail.candidate_name)}</div>
                    <div className="text-slate-500">
                      {String(interviewDetail.current_designation || 'Candidate')} · {String(interviewDetail.total_experience_years || 0)} yrs
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-500">Target Job</div>
                    <div className="font-semibold">{String(interviewDetail.job_title)} ({String(interviewDetail.job_code)})</div>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-500">Resume Summary</div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed mt-1">
                      {String(interviewDetail.resume_summary || 'No resume summary recorded')}
                    </p>
                  </div>
                </div>
              )}

              {/* TAB 4: REAL-TIME CHAT */}
              {rightTab === 'chat' && (
                <div className="p-4 flex flex-col h-[500px]">
                  <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                    {roomState?.chatMessages.map((m) => (
                      <div key={m.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 text-xs">
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">{m.sender_name}</span>
                          <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <div className="mt-1 text-slate-700 dark:text-slate-300">{m.message_text}</div>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={sendChat} className="pt-3 flex gap-2">
                    <input
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Send message to room..."
                      className="flex-1 px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                    <button type="submit" className="px-3 py-2 bg-blue-700 text-white rounded-lg cursor-pointer">
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom / Follow-Up Question Modal */}
      {showCustomModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={publishCustom} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-lg space-y-3">
            <h3 className="text-base font-bold">Publish Custom / Follow-Up Question</h3>
            <input required placeholder="Question Title" value={customQ.title} onChange={(e) => setCustomQ({ ...customQ, title: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <textarea required rows={3} placeholder="Prompt / Scenario" value={customQ.description} onChange={(e) => setCustomQ({ ...customQ, description: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-3 gap-2">
              <input required placeholder="Module" value={customQ.module} onChange={(e) => setCustomQ({ ...customQ, module: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required placeholder="Topic" value={customQ.topic} onChange={(e) => setCustomQ({ ...customQ, topic: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required type="number" min={1} max={100} value={customQ.maxMarks} onChange={(e) => setCustomQ({ ...customQ, maxMarks: Number(e.target.value) })} className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <textarea required rows={2} placeholder="Expected Answer (hidden from candidate)" value={customQ.expectedAnswer} onChange={(e) => setCustomQ({ ...customQ, expectedAnswer: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCustomModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Publish Now</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function RemoteVideoTile({
  stream,
  peers,
  userId,
}: {
  stream: MediaStream;
  peers: PresencePeer[];
  userId: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);

  const peer = peers.find((p) => p.userId === userId);
  return (
    <div className="relative aspect-video bg-slate-950 rounded-lg overflow-hidden">
      <video ref={ref} autoPlay playsInline className="w-full h-full object-cover" />
      <div className="absolute bottom-2 left-2 px-2 py-0.5 bg-black/70 text-white text-[11px] font-mono rounded">
        {peer?.displayName || userId}
      </div>
    </div>
  );
}
