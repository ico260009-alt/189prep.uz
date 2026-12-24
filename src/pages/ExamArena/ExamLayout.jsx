import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark, LogOut, ChevronLeft, ChevronRight, Pause, Play, Flag, Clock, AlertCircle, Grid3x3,
  CloudCheck, CloudOff, Loader2,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import HighlightableText from '../../components/exam/HighlightableText';
import MathText from '../../components/MathText';
import Modal from '../../components/ui/Modal';
import { LoadingState } from '../../components/ui/States';
import QuestionInput from '../../components/exam/questionTypes/QuestionInput';
import { TYPE_LABELS } from '../../components/exam/questionTypes/labels';
import { examApi, ExamApiError } from '../../lib/examApiClient';
import {
  answerForUi, buildResult, clockOffsetMs, formatClock, isAnswered, pauseSecondsLeft, remainingSeconds,
} from '../../lib/examLogic';
import { useExamAutosave, clearPending } from './useExamAutosave';
import ExamPdf from './ExamPdf';
import './Exam.css';

// The server owns the exam: its deadline (which moves only with a server-side pause), the
// saved answers, the submission and the score. This component shows that state, keeps a
// local copy of answers for the screen, and autosaves every change (useExamAutosave).
// localStorage keeps only the screen position, A-Level progress between papers, and the
// answers not yet acknowledged by the server.

function getExamKey(testId, customConfig) {
  if (customConfig?.isALevel) return `alevel:${(customConfig.papers || []).map((p) => p.id).join(',')}`;
  if (customConfig) return `custom:${(customConfig.questionIds || []).join(',') || 'random'}`;
  return `test:${testId}`;
}

const PROGRESS_TTL_MS = 6 * 60 * 60 * 1000;
const progressKey = (examKey) => `exam_progress:${examKey}`;
const resultKey = (examKey) => `exam_result:${examKey}`;

function readCached(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed.savedAt || Date.now() - parsed.savedAt > PROGRESS_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

function writeCached(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...value, savedAt: Date.now() }));
  } catch { /* quota or private mode: never let caching break the exam */ }
}

function clearExamCache(examKey) {
  localStorage.removeItem(progressKey(examKey));
  localStorage.removeItem(resultKey(examKey));
}

function readPendingForUi(sessionId) {
  try { return JSON.parse(localStorage.getItem(`exam_pending:${sessionId}`) || '{}') || {}; } catch { return {}; }
}

const NUMERIC_RE = /^[-+]?(\d+([.,]\d*)?|[.,]\d+)([eE][-+]?\d{1,3})?$/;

const SAVE_LABELS = {
  idle: null,
  saving: 'Saqlanmoqda…',
  saved: 'Saqlandi',
  offline: 'Internet yo‘q: javoblar shu qurilmada saqlanmoqda',
  error: 'Saqlashda xato, qayta urinilmoqda',
  closed: 'Imtihon yakunlangan',
};

export default function ExamLayout({ user, testId, customConfig, onExamComplete, onExit }) {
  const examKey = getExamKey(testId, customConfig);
  const [questions, setQuestions] = useState([]);
  const [testInfo, setTestInfo] = useState(null);
  const [hasPdf, setHasPdf] = useState(false); // of the paper this exam started with
  const [loading, setLoading] = useState(true);
  const [sessionId, setSessionId] = useState(null);
  const [retryCount, setRetryCount] = useState(0);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [flags, setFlags] = useState(new Set());          // this attempt's "review later" marks
  const [bookmarks, setBookmarks] = useState(new Set());  // saved questions (bookmarks table)

  // Server time. serverState.deadline is authoritative; offset maps device time to server time.
  const [serverState, setServerState] = useState(null);
  const offsetRef = useRef(0);
  const [clientDeadline, setClientDeadline] = useState(null); // custom tests: no server timer
  const [now, setNow] = useState(() => Date.now());
  const [pauseBusy, setPauseBusy] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [showGrid, setShowGrid] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [examNotice, setExamNotice] = useState(null);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showFlagged, setShowFlagged] = useState(false);
  const [showErrorReport, setShowErrorReport] = useState(false);
  const [reportMessage, setReportMessage] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  // Time on each question (ms), counted while it is on screen and the exam is running.
  const timeSpent = useRef({});
  const activeSince = useRef(null);

  // A-Level: each paper is submitted (and graded on the server) when it is finished.
  const [savedALevel] = useState(() => (customConfig?.isALevel ? readCached(progressKey(examKey)) : null));
  const [currentPaperIndex, setCurrentPaperIndex] = useState(() => savedALevel?.alevelPaperIndex || 0);
  const [isALevelBreak, setIsALevelBreak] = useState(false);
  const [allALevelResults, setAllALevelResults] = useState(() => savedALevel?.allALevelResults || []);
  const [isAiGrading, setIsAiGrading] = useState(false);

  const isTimedByServer = !!serverState?.deadline;
  const paused = !!serverState?.paused;

  const applyState = useCallback((state, sentAt, receivedAt) => {
    if (!state) return;
    if (sentAt && receivedAt && state.serverNow) offsetRef.current = clockOffsetMs(state.serverNow, sentAt, receivedAt);
    setServerState(state);
  }, []);

  const finishFromServer = useCallback(async (sid, meta) => {
    // The session is already completed (another tab, an earlier submit, or the time ran
    // out while away): show its stored result.
    const data = await examApi.review(sid);
    const resultObj = buildResult({ ...data, sessionId: sid }, meta);
    clearPending(sid);
    clearExamCache(examKey);
    onExamComplete(resultObj);
  }, [examKey, onExamComplete]);

  const autosave = useExamAutosave(sessionId, {
    enabled: !!sessionId && !submitting,
    onState: (state) => setServerState((prev) => ({ ...prev, ...state })),
    onClosed: (code) => {
      if (code === 'paused') { refreshState(); return; }
      if (code === 'expired') { handleSubmitRef.current({ auto: true }); return; }
      if (code === 'closed' && sessionId) {
        finishFromServer(sessionId, resultMeta()).catch(() => setExamNotice({ tone: 'error', text: 'Imtihon yakunlangan. Natijani “Natijalarim” bo‘limida ko‘ring.' }));
      }
    },
  });

  const resultMeta = () => ({
    subjectName: testInfo?.title || testInfo?.subject || customConfig?.subject || 'Test',
    testId: testId || testInfo?.id || null,
    examSystem: testInfo?.exam_system || (customConfig?.isALevel ? 'alevel' : (customConfig ? 'custom' : 'dtm')),
  });

  // Restores saved answers, flags and time from the server, then anything this device
  // had not sent yet (newer than the server copy).
  const restoreAnswers = useCallback((qs, saved, sid) => {
    const byId = new Map(qs.map((q) => [q.id, q]));
    const next = {};
    const nextFlags = new Set();
    for (const row of saved || []) {
      const q = byId.get(row.questionId);
      if (!q) continue;
      if (row.answer !== null && row.answer !== undefined) next[q.id] = answerForUi(q, row.answer);
      if (row.flagged) nextFlags.add(q.id);
      timeSpent.current[q.id] = Math.max(timeSpent.current[q.id] || 0, row.timeSpentMs || 0);
    }
    for (const item of Object.values(readPendingForUi(sid))) {
      const q = byId.get(item.questionId);
      if (!q) continue;
      if (item.answer === null || item.answer === undefined) delete next[q.id];
      else next[q.id] = answerForUi(q, item.answer);
      if (item.flagged) nextFlags.add(q.id); else nextFlags.delete(q.id);
    }
    setAnswers(next);
    setFlags(nextFlags);
  }, []);

  // Load the exam.
  useEffect(() => {
    let ignore = false;

    async function startServerExam(paperTestId) {
      const sentAt = Date.now();
      const start = await examApi.start(paperTestId);
      if (ignore) return null;
      setSessionId(start.sessionId);
      if (start.state) applyState(start.state, sentAt, Date.now());
      const qSent = Date.now();
      let qData;
      try {
        qData = await examApi.questions(start.sessionId);
      } catch (err) {
        if (err instanceof ExamApiError && err.code === 'completed') {
          await finishFromServer(start.sessionId, { subjectName: null, testId: paperTestId });
          return null;
        }
        throw err;
      }
      if (ignore) return null;
      if (qData.state) applyState(qData.state, qSent, Date.now());
      setHasPdf(qData.hasPdf === true);
      setQuestions(qData.questions || []);
      // Never a silent surprise: say so when the test holds fewer questions than announced.
      const served = qData.questions?.length || 0;
      if (qData.declaredCount > served) {
        setExamNotice({ tone: 'warning', text: `Bu testda hozircha ${served} ta savol bor (e’lon qilingani: ${qData.declaredCount}). Natija shu savollar bo‘yicha hisoblanadi.` });
      }
      restoreAnswers(qData.questions || [], qData.saved, start.sessionId);
      return start.sessionId;
    }

    async function loadData() {
      try {
        setLoading(true);
        const cachedResult = readCached(resultKey(examKey));
        if (cachedResult) {
          setLoading(false);
          onExamComplete(cachedResult.examResult);
          return;
        }
        const cachedProgress = readCached(progressKey(examKey));

        if (customConfig?.isALevel) {
          const paper = customConfig.papers[currentPaperIndex];
          setTestInfo({ ...paper, exam_system: 'alevel' });
          const sid = await startServerExam(paper.id);
          if (sid && cachedProgress?.sessionId === sid) setCurrentIndex(cachedProgress.currentIndex || 0);
        } else if (customConfig) {
          setTestInfo({ subject: customConfig.subject, duration_minutes: customConfig.duration_minutes });
          const { data: auth } = await supabase.auth.getSession();
          const startRes = await fetch('/api/start-practice', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.session?.access_token || ''}` },
            body: JSON.stringify({ questionIds: customConfig.questionIds }),
          });
          if (!startRes.ok) throw new Error('Failed to start custom session');
          const { sessionId: sid } = await startRes.json();
          if (ignore) return;
          setSessionId(sid);
          const { data: qData } = await supabase.rpc('get_practice_questions', { p_session_id: sid });
          if (ignore) return;
          setQuestions(qData || []);
          let saved = [];
          try { saved = (await examApi.state(sid)).saved || []; } catch { /* autosave not available yet */ }
          restoreAnswers(qData || [], saved, sid);
          // A custom test has no server deadline; its timer is kept on this device.
          const sameSession = cachedProgress?.sessionId === sid;
          setClientDeadline(sameSession && cachedProgress.clientDeadline
            ? cachedProgress.clientDeadline
            : Date.now() + (customConfig.duration_minutes || 60) * 60_000);
          if (sameSession) setCurrentIndex(cachedProgress.currentIndex || 0);
        } else if (testId) {
          const [{ data: testData }, bookmarksResult] = await Promise.all([
            supabase.from('mock_tests').select('*').eq('id', testId).single(),
            user ? supabase.from('bookmarks').select('question_id').eq('user_id', user.id) : Promise.resolve({ data: null }),
          ]);
          if (ignore) return;
          if (testData) setTestInfo(testData);
          if (bookmarksResult?.data) setBookmarks(new Set(bookmarksResult.data.map((b) => b.question_id)));
          const sid = await startServerExam(testId);
          if (sid && cachedProgress?.sessionId === sid) setCurrentIndex(cachedProgress.currentIndex || 0);
        }
      } catch (error) {
        console.error('Error loading test', error);
        if (!ignore) setTestInfo((prev) => ({ ...(prev || {}), error: error.message, errorCode: error.code }));
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    if (testId || customConfig) loadData();
    return () => { ignore = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testId, customConfig, user?.id, currentPaperIndex, retryCount]);

  // Screen position (and A-Level progress) survives a reload.
  useEffect(() => {
    if (!sessionId || loading) return;
    writeCached(progressKey(examKey), {
      sessionId,
      currentIndex,
      clientDeadline: clientDeadline || undefined,
      alevelPaperIndex: customConfig?.isALevel ? currentPaperIndex : undefined,
      allALevelResults: customConfig?.isALevel ? allALevelResults : undefined,
    });
  }, [sessionId, currentIndex, loading, examKey, customConfig, currentPaperIndex, allALevelResults, clientDeadline]);

  // One clock tick per second drives the timer display.
  useEffect(() => {
    if (loading || submitting) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [loading, submitting]);

  const refreshState = useCallback(async () => {
    if (!sessionId || !isTimedByServer) return;
    const sentAt = Date.now();
    try {
      const data = await examApi.state(sessionId);
      applyState(data.state, sentAt, Date.now());
      if (data.state?.status === 'completed') finishFromServer(sessionId, resultMeta()).catch(() => {});
    } catch { /* keep the last known state; the next tick retries */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, isTimedByServer, applyState]);

  // Re-read the server clock when the tab comes back (a sleeping device stops timers).
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') refreshState(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refreshState]);

  const timeLeft = isTimedByServer
    ? remainingSeconds(serverState.deadline, offsetRef.current, now)
    : clientDeadline ? Math.max(0, Math.ceil((clientDeadline - now) / 1000)) : null;
  const pauseLeft = paused ? pauseSecondsLeft(serverState, offsetRef.current, now) : 0;
  const totalSeconds = (testInfo?.duration_minutes || customConfig?.duration_minutes || 0) * 60;

  // Time is up: submit. The server grades what it has if this request is late.
  useEffect(() => {
    if (loading || submitting || paused || timeLeft === null || questions.length === 0) return;
    if (timeLeft <= 0) handleSubmitRef.current({ auto: true });
  }, [timeLeft, loading, submitting, paused, questions.length]);

  // A pause that used up its allowance ends on the server by itself; pick that up.
  useEffect(() => {
    if (paused && pauseLeft <= 0) refreshState();
  }, [paused, pauseLeft, refreshState]);

  // Warn before closing the tab mid-exam (answers are saved, but the clock keeps running).
  useEffect(() => {
    if (loading || submitting || !sessionId) return undefined;
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [loading, submitting, sessionId]);

  // ---- time per question ----
  const stopClock = useCallback(() => {
    const q = questions[currentIndex];
    if (q && activeSince.current) {
      timeSpent.current[q.id] = (timeSpent.current[q.id] || 0) + (Date.now() - activeSince.current);
    }
    activeSince.current = null;
  }, [questions, currentIndex]);

  useEffect(() => {
    if (loading || paused || submitting) return undefined;
    activeSince.current = Date.now();
    return () => stopClock();
  }, [currentIndex, loading, paused, submitting, stopClock]);

  const timeFor = (qid) => {
    const running = questions[currentIndex]?.id === qid && activeSince.current ? Date.now() - activeSince.current : 0;
    return (timeSpent.current[qid] || 0) + running;
  };

  // ---- answers and flags ----
  const sendItem = (q, value, flagged) => {
    if (!q || !sessionId) return;
    if (q.question_type === 'numeric' && value !== null && value !== undefined && !NUMERIC_RE.test(String(value).trim())) return;
    autosave.queue(q.id, { answer: isAnswered(q, value) ? value : null, flagged, timeSpentMs: timeFor(q.id) });
  };

  const setAnswer = (q, value) => {
    if (paused || submitting) return;
    setAnswers((prev) => {
      const next = { ...prev };
      if (value === null || value === undefined || value === '') delete next[q.id]; else next[q.id] = value;
      return next;
    });
    sendItem(q, value, flags.has(q.id));
  };

  const toggleFlag = (q) => {
    const on = !flags.has(q.id);
    setFlags((prev) => {
      const next = new Set(prev);
      if (on) next.add(q.id); else next.delete(q.id);
      return next;
    });
    sendItem(q, answers[q.id] ?? null, on);
  };

  const goTo = (index) => {
    if (index < 0 || index >= questions.length) return;
    const q = questions[currentIndex];
    stopClock();
    // Record time on the question being left (with its current answer and flag).
    if (q && (timeSpent.current[q.id] || 0) > 1000) sendItem(q, answers[q.id] ?? null, flags.has(q.id));
    setCurrentIndex(index);
  };

  const toggleBookmark = async (questionId) => {
    const isBookmarked = bookmarks.has(questionId);
    setBookmarks((prev) => {
      const next = new Set(prev);
      if (isBookmarked) next.delete(questionId); else next.add(questionId);
      return next;
    });
    try {
      if (isBookmarked) await supabase.from('bookmarks').delete().match({ user_id: user.id, question_id: questionId });
      else await supabase.from('bookmarks').insert([{ user_id: user.id, question_id: questionId }]);
    } catch (err) {
      console.error('Failed to toggle bookmark', err);
      setBookmarks((prev) => {
        const next = new Set(prev);
        if (isBookmarked) next.add(questionId); else next.delete(questionId);
        return next;
      });
    }
  };

  // ---- pause ----
  const togglePause = async () => {
    if (!sessionId || pauseBusy || !isTimedByServer) return;
    setPauseBusy(true);
    const sentAt = Date.now();
    try {
      const data = paused ? await examApi.resume(sessionId) : await examApi.pause(sessionId);
      applyState(data.state, sentAt, Date.now());
    } catch (err) {
      setExamNotice({ tone: 'warning', text: err.code === 'pause_limit' ? 'Pauza limiti tugagan (2 marta, jami 5 daqiqa).' : `Pauzani o‘zgartirib bo‘lmadi: ${err.message}` });
    } finally {
      setPauseBusy(false);
    }
  };

  // ---- submit ----
  const gradeEssay = async (essayQuestion, essayText) => {
    try {
      const apiUrl = import.meta.env.VITE_API_URL || (window.location.hostname === 'localhost' ? 'http://localhost:3001' : '');
      const { data: auth } = await supabase.auth.getSession();
      const response = await fetch(`${apiUrl}/api/grade-essay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.session?.access_token || ''}` },
        body: JSON.stringify({
          sessionId, topic: essayQuestion.text || 'Mavzu kiritilmagan', essay: essayText, lang: 'uz',
          essayType: testInfo?.exam_system === 'ielts' ? 'ielts_task2' : 'onatili',
        }),
      });
      const data = await response.json();
      let score = null;
      const match = data?.score ? String(data.score).match(/([0-9]+[.,]?[0-9]*)/) : null;
      if (match) score = parseFloat(match[0].replace(',', '.'));
      return { score, max: score === null ? null : (testInfo?.exam_system === 'ielts' ? 9 : 24), feedback: data };
    } catch (err) {
      console.error('Essay grading error:', err);
      return null;
    }
  };

  const submitToServer = async () => {
    stopClock();
    const data = await examApi.submit(sessionId, answers);
    if (data.alreadySubmitted) return { ...(await examApi.review(sessionId)), sessionId };
    return data;
  };

  const handleSubmit = async ({ auto = false } = {}) => {
    if (submittingRef.current || isAiGrading || !sessionId) return;
    submittingRef.current = true;
    setSubmitting(true);
    if (auto) setExamNotice({ tone: 'warning', text: 'Vaqt tugadi. Javoblaringiz topshirilmoqda…' });

    try {
      if (customConfig?.isALevel) {
        setIsAiGrading(true);
        const data = await submitToServer();
        const paper = customConfig.papers[currentPaperIndex];
        const newResults = [...allALevelResults, {
          paperId: paper?.id, sessionId, score: Number(data.score) || 0, maxScore: Number(data.maxScore) || 0,
          gradedQuestions: data.gradedQuestions || [], correctCount: Number(data.correctCount) || 0,
          unansweredCount: Number(data.unansweredCount) || 0, timeSpentSeconds: data.timeSpentSeconds ?? 0,
        }];
        setAllALevelResults(newResults);
        clearPending(sessionId);
        if (currentPaperIndex < customConfig.papers.length - 1) {
          writeCached(progressKey(examKey), { sessionId: null, currentIndex: 0, alevelPaperIndex: currentPaperIndex + 1, allALevelResults: newResults });
          setIsAiGrading(false);
          setShowReviewModal(false);
          setIsALevelBreak(true);
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }
        const combined = {
          score: newResults.reduce((s, r) => s + r.score, 0),
          maxScore: newResults.reduce((s, r) => s + r.maxScore, 0),
          correctCount: newResults.reduce((s, r) => s + r.correctCount, 0),
          unansweredCount: newResults.reduce((s, r) => s + r.unansweredCount, 0),
          timeSpentSeconds: newResults.reduce((s, r) => s + (r.timeSpentSeconds || 0), 0),
          gradedQuestions: newResults.flatMap((r) => r.gradedQuestions),
        };
        const resultObj = buildResult(combined, {
          subjectName: `A-Level Mathematics (${customConfig.level}) - ${customConfig.combo}`,
          testId: customConfig.papers[0].id, examSystem: 'alevel',
        });
        resultObj.sessionIds = newResults.map((r) => r.sessionId);
        setShowReviewModal(false);
        writeCached(resultKey(examKey), { examResult: resultObj });
        localStorage.removeItem(progressKey(examKey));
        setIsAiGrading(false);
        onExamComplete(resultObj);
        return;
      }

      const essayQuestion = questions.find((q) => q.question_type === 'essay');
      const essayText = essayQuestion ? (answers[essayQuestion.id] || '') : '';
      const shouldGradeEssay = !!essayQuestion && essayText.trim().length > 30;
      if (shouldGradeEssay) setIsAiGrading(true);

      // Essay grading (AI) and server grading are independent: run them together.
      const [data, essay] = await Promise.all([
        submitToServer(),
        shouldGradeEssay ? gradeEssay(essayQuestion, essayText) : Promise.resolve(null),
      ]);
      setIsAiGrading(false);
      const resultObj = buildResult({ ...data, sessionId }, { ...resultMeta(), essay });
      setShowReviewModal(false);
      clearPending(sessionId);
      writeCached(resultKey(examKey), { examResult: resultObj });
      localStorage.removeItem(progressKey(examKey));
      onExamComplete(resultObj);
    } catch (error) {
      console.error(error);
      setIsAiGrading(false);
      submittingRef.current = false;
      setSubmitting(false);
      setExamNotice({ tone: 'error', text: `Javoblarni yuborib bo‘lmadi: ${error.message}. Javoblaringiz saqlangan, qayta topshiring.` });
    }
  };
  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  const submitErrorReport = async () => {
    if (!reportMessage.trim()) return;
    setIsSubmittingReport(true);
    try {
      const q = questions[currentIndex];
      const { error } = await supabase.from('error_reports').insert([{
        test_id: testId || testInfo?.id || null, question_id: q ? q.id : null, user_id: user?.id, message: reportMessage.trim(),
      }]);
      if (error) throw error;
      setExamNotice({ tone: 'success', text: 'Xabaringiz yuborildi. Rahmat!' });
      setShowErrorReport(false);
      setReportMessage('');
    } catch (err) {
      setExamNotice({ tone: 'error', text: `Xabarni yuborib bo‘lmadi: ${err.message}` });
    } finally {
      setIsSubmittingReport(false);
    }
  };

  // Leave now, continue later: the server keeps the session and its answers; its clock
  // keeps running.
  const handleLeave = async () => {
    await autosave.flush();
    onExit();
  };

  // End this attempt without a result.
  const handleAbandon = async () => {
    if (sessionId) {
      try { await examApi.abandon(sessionId); } catch { /* the session expires on its own */ }
      clearPending(sessionId);
    }
    clearExamCache(examKey);
    onExit();
  };

  const counts = useMemo(() => {
    const answered = questions.filter((q) => isAnswered(q, answers[q.id])).length;
    return { answered, unanswered: questions.length - answered, flagged: questions.filter((q) => flags.has(q.id)).length };
  }, [questions, answers, flags]);

  // ---------- render ----------

  if (loading) return <div className="exam-state"><LoadingState label="Savollar yuklanmoqda…" /></div>;

  if (isAiGrading) {
    return (
      <div className="exam-state">
        <div className="state state--center" role="status" aria-live="polite">
          <span className="spinner spinner--lg" aria-hidden="true" />
          <p className="state__title">Javoblar tekshirilmoqda</p>
          <p className="state__body">Natija serverda hisoblanmoqda. Esse bo‘lsa, u sun’iy intellekt tomonidan baholanadi.</p>
        </div>
      </div>
    );
  }

  if (isALevelBreak) {
    return (
      <div className="exam-state">
        <div className="state state--center">
          <h1 className="t-page">Tanaffus vaqti</h1>
          <p className="state__body">{customConfig?.papers[currentPaperIndex]?.title} qismi yakunlandi. Tayyor bo‘lganingizda keyingi qismni boshlang.</p>
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={() => {
              setAnswers({});
              setFlags(new Set());
              timeSpent.current = {};
              setServerState(null);
              setSessionId(null);
              setCurrentIndex(0);
              setIsALevelBreak(false);
              setCurrentPaperIndex((p) => p + 1);
            }}
          >
            Keyingi qismga o‘tish
          </button>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    const notReady = testInfo?.errorCode === 'test_not_ready';
    // The server could not read this exam just now (503). Nothing is lost, so nothing is cleared.
    const unavailable = testInfo?.errorCode === 'retry';
    const isSessionError = testInfo?.error && /expired|invalid|over/i.test(testInfo.error);
    return (
      <div className="exam-state">
        <div className="state state--center">
          <p className="state__title">{unavailable ? 'Test hozir ochilmadi' : notReady ? 'Test hali tayyor emas' : isSessionError ? 'Sessiya muddati tugagan' : 'Savollar topilmadi'}</p>
          <p className="state__body">
            {unavailable
              ? 'Server vaqtincha javob bermadi. Test o‘zgarmadi, saqlangan javoblaringiz joyida. Birozdan keyin qayta urinib ko‘ring.'
              : notReady
              ? 'Bu testning savollari tekshirilmoqda. Birozdan keyin qayta urinib ko‘ring yoki boshqa testni tanlang.'
              : isSessionError
              ? 'Imtihon sessiyasi muddati tugagan. Yangi sessiya boshlash uchun qayta urinib ko‘ring.'
              : testInfo?.error ? `Xato: ${testInfo.error}` : 'Bu test uchun hali savollar kiritilmagan yoki yuklashda xatolik bo‘ldi.'}
          </p>
          <div className="cluster" style={{ justifyContent: 'center' }}>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => { if (!unavailable) clearExamCache(examKey); setTestInfo(null); setQuestions([]); setLoading(true); setRetryCount((c) => c + 1); }}
            >
              Qayta urinish
            </button>
            <button type="button" onClick={onExit} className="btn">Orqaga qaytish</button>
          </div>
        </div>
      </div>
    );
  }

  const currentQ = questions[currentIndex];
  const progressPercent = Math.round((counts.answered / questions.length) * 100);
  const timerPercent = totalSeconds > 0 && timeLeft !== null ? (timeLeft / totalSeconds) * 100 : 100;
  const lowTime = timeLeft !== null && timeLeft <= 5 * 60;
  const pausesLeft = serverState ? Math.max(0, (serverState.maxPauses || 0) - (serverState.pauseCount || 0)) : 0;
  const pauseBlocked = !paused && (!isTimedByServer || pausesLeft <= 0 || (serverState.pausedSeconds || 0) >= (serverState.pauseAllowanceSeconds || 0));
  const saveLabel = SAVE_LABELS[autosave.status];
  const typeLabel = currentQ ? TYPE_LABELS[currentQ.question_type || 'mcq'] : null;

  const dtmSection = () => {
    const mains = (testInfo.subject || '').split('|');
    if (currentIndex < 10) return 'Majburiy: ona tili';
    if (currentIndex < 20) return 'Majburiy: matematika';
    if (currentIndex < 30) return 'Majburiy: O‘zbekiston tarixi';
    if (currentIndex < 60) return `Asosiy fan: ${mains[0] || '1-asosiy fan'}`;
    if (currentIndex < 90) return `Asosiy fan: ${mains[1] || '2-asosiy fan'}`;
    return 'DTM testi';
  };

  const answerGrid = (onPick, showCurrent) => (
    <div className="qgrid" role="list">
      {questions.map((q, i) => {
        const answered = isAnswered(q, answers[q.id]);
        const flagged = flags.has(q.id);
        return (
          <button
            key={q.id}
            type="button"
            role="listitem"
            className="qgrid__cell fig"
            data-answered={answered || undefined}
            data-flag={flagged || undefined}
            aria-current={showCurrent && i === currentIndex ? 'step' : undefined}
            aria-label={`${i + 1}-savol, ${answered ? 'javob berilgan' : 'javob berilmagan'}${flagged ? ', qayta ko‘rish uchun belgilangan' : ''}`}
            onClick={() => onPick(i)}
          >
            {i + 1}
          </button>
        );
      })}
    </div>
  );

  const legend = (
    <ul className="qlegend list-plain t-xs t-muted">
      <li><span className="qlegend__key" data-answered="true" aria-hidden="true" /> Javob berilgan</li>
      <li><span className="qlegend__key" aria-hidden="true" /> Javob berilmagan</li>
      <li><span className="qlegend__key" data-flag="true" aria-hidden="true" /> Qayta ko‘rish</li>
    </ul>
  );

  const compactSheetInput = (q, idx) => {
    const type = q.question_type || 'mcq';
    if (['mcq', 'matching', 'true_false'].includes(type) && Array.isArray(q.options)) {
      return (
        <div className="groove" role="radiogroup" aria-label={`${idx + 1}-savol variantlari`}>
          {q.options.map((_, oIdx) => (
            <button key={oIdx} type="button" role="radio" aria-checked={answers[q.id] === oIdx} aria-pressed={answers[q.id] === oIdx} onClick={() => setAnswer(q, oIdx)} disabled={paused}>
              {String.fromCharCode(65 + oIdx)}
            </button>
          ))}
        </div>
      );
    }
    return <QuestionInput question={q} value={answers[q.id]} onChange={(v) => setAnswer(q, v)} number={idx + 1} />;
  };

  return (
    <div className="exam">
      <header className="exam__bar">
        <div className="exam__id">
          <img className="wordmark__mark" src="/logo-189-ink.png" alt="" width="213" height="120" />
          <div className="exam__title">
            <span className="t-strong truncate">{testInfo?.title || testInfo?.subject || 'Imtihon'}</span>
            {testInfo?.exam_system === 'dtm' && !hasPdf && <span className="t-xs t-muted">{dtmSection()}</span>}
          </div>
        </div>

        <div className="exam__timer" data-low={lowTime || undefined}>
          <Clock size={16} aria-hidden="true" />
          <span className="fig exam__time" role="timer" aria-live="off" aria-label={timeLeft === null ? 'Vaqt cheklanmagan' : `Qolgan vaqt ${formatClock(timeLeft)}`} data-testid="exam-timer">
            {timeLeft === null ? '—' : formatClock(timeLeft)}
          </span>
          {isTimedByServer && (
            <button
              type="button"
              className="btn btn--icon btn--ghost btn--sm"
              onClick={togglePause}
              disabled={pauseBusy || (pauseBlocked && !paused)}
              aria-pressed={paused}
              aria-label={paused ? 'Davom ettirish' : `Pauza (yana ${pausesLeft} marta mumkin)`}
              title={pauseBlocked && !paused ? 'Pauza limiti tugagan (2 marta, jami 5 daqiqa)' : undefined}
              data-testid="pause-button"
            >
              {paused ? <Play size={16} /> : <Pause size={16} />}
            </button>
          )}
          <span className="meter exam__meter" aria-hidden="true"><span style={{ '--v': Math.max(0, Math.min(1, timerPercent / 100)) }} /></span>
        </div>

        <div className="exam__tools">
          {saveLabel && (
            <span className="exam__save t-xs" data-status={autosave.status} role="status" aria-live="polite" data-testid="save-status">
              {autosave.status === 'saved' && <CloudCheck size={14} aria-hidden="true" />}
              {(autosave.status === 'offline' || autosave.status === 'error') && <CloudOff size={14} aria-hidden="true" />}
              {autosave.status === 'saving' && <Loader2 size={14} aria-hidden="true" className="exam__spin" />}
              <span className="exam__tool-label">{saveLabel}</span>
            </span>
          )}
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowFlagged(true)}>
            <Flag size={16} aria-hidden="true" /> <span className="exam__tool-label">Belgilanganlar</span>{counts.flagged > 0 && <span className="fig"> {counts.flagged}</span>}
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowErrorReport(true)}>
            <AlertCircle size={16} aria-hidden="true" /> <span className="exam__tool-label">Xato haqida</span>
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowExitConfirm(true)}>
            <LogOut size={16} aria-hidden="true" /> <span className="exam__tool-label">Chiqish</span>
          </button>
        </div>
      </header>

      {examNotice && (
        <div className={`notice notice--${examNotice.tone} exam__paused`} role={examNotice.tone === 'error' ? 'alert' : 'status'}>
          <p>{examNotice.text}</p>
          <button type="button" className="btn btn--ghost btn--sm" style={{ marginLeft: 'auto' }} onClick={() => setExamNotice(null)}>Yopish</button>
        </div>
      )}

      {paused ? (
        <div className="exam-state" data-testid="pause-screen">
          <div className="state state--center" role="status">
            <Pause size={28} aria-hidden="true" />
            <p className="state__title">Pauza</p>
            <p className="state__body">
              Taymer to‘xtatilgan va savollar yashirilgan. Pauza vaqti qoldi: <span className="fig t-strong">{formatClock(pauseLeft)}</span>.
              Vaqt tugasa, imtihon o‘zi davom etadi.
            </p>
            <button type="button" className="btn btn--primary btn--lg" onClick={togglePause} disabled={pauseBusy}>
              <Play size={16} aria-hidden="true" /> Davom ettirish
            </button>
          </div>
        </div>
      ) : hasPdf ? (
        <div className="exam__pdf">
          <div className="exam__paper">
            <ExamPdf sessionId={sessionId} />
          </div>
          <section className="exam__sheet" aria-label="Javoblar varaqasi">
            <h2 className="t-title t-strong">Javoblar varaqasi</h2>
            <ol className="list-plain stack">
              {questions.map((q, idx) => (
                <li key={q.id} className="exam__sheet-row">
                  <div className="t-strong">
                    {q.text && q.text.replace(/<[^>]+>/g, '').trim() !== '' ? <MathText>{q.text}</MathText> : `Savol ${idx + 1}`}
                  </div>
                  {compactSheetInput(q, idx)}
                </li>
              ))}
            </ol>
            <button type="button" className="btn btn--primary btn--lg btn--block btn-submit-exam" onClick={() => setShowReviewModal(true)} disabled={submitting}>
              <Flag size={16} aria-hidden="true" /> Imtihonni yakunlash
            </button>
          </section>
        </div>
      ) : (
        <div className="exam__body">
          <main className="exam__main">
            <div className="exam__progress">
              <span className="t-small"><span className="fig t-strong">{currentIndex + 1}</span> <span className="t-muted">/ {questions.length}</span></span>
              <span className="meter" aria-hidden="true"><span style={{ '--v': progressPercent / 100 }} /></span>
              <span className="t-xs t-muted"><span className="fig">{counts.answered}</span> javob berilgan</span>
            </div>

            {currentQ && (
              <article className="exam__q" aria-labelledby={`q-${currentQ.id}`}>
                <div className="exam__q-head">
                  <h1 id={`q-${currentQ.id}`} className="t-small t-muted">
                    {currentQ.question_type === 'essay' ? 'Esse' : `${currentIndex + 1}-savol`}
                    {typeLabel && currentQ.question_type !== 'essay' && `, ${typeLabel}`}
                  </h1>
                  <div className="cluster" style={{ gap: 'var(--space-2xs)' }}>
                    <button type="button" className="btn btn--ghost btn--sm" aria-pressed={flags.has(currentQ.id)} onClick={() => toggleFlag(currentQ)} data-testid="flag-button">
                      <Flag size={16} fill={flags.has(currentQ.id) ? 'currentColor' : 'none'} aria-hidden="true" />
                      {flags.has(currentQ.id) ? 'Belgilangan' : 'Qayta ko‘rish'}
                    </button>
                    {currentQ.question_type !== 'essay' && user && (
                      <button type="button" className="btn btn--ghost btn--sm btn--icon" aria-pressed={bookmarks.has(currentQ.id)} aria-label={bookmarks.has(currentQ.id) ? 'Saqlanganlardan olib tashlash' : 'Saqlanganlarga qo‘shish'} title="Saqlanganlar" onClick={() => toggleBookmark(currentQ.id)}>
                        <Bookmark size={16} fill={bookmarks.has(currentQ.id) ? 'currentColor' : 'none'} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {currentQ.question_type === 'essay' ? (
                  <div className="stack stack-sm">
                    <p className="exam__q-text t-strong">Mavzu: {currentQ.text}</p>
                    <p className="t-small t-muted">Fikringizni erkin bayon qiling. Topshirganingizdan keyin esse AI tomonidan taxminiy baholanadi. Bu baho test ballidan alohida ko‘rsatiladi.</p>
                  </div>
                ) : (
                  <HighlightableText text={currentQ.text} id={currentQ.id} className="exam__q-text exam-q-text" />
                )}

                {currentQ.image_url && <img src={currentQ.image_url} alt={`${currentIndex + 1}-savol rasmi`} className="exam__q-img" />}

                <QuestionInput
                  question={currentQ}
                  value={answers[currentQ.id]}
                  onChange={(v) => setAnswer(currentQ, v)}
                  labelledBy={`q-${currentQ.id}`}
                  number={currentIndex + 1}
                />
              </article>
            )}

            <div className="exam__controls">
              <button type="button" className="btn" disabled={currentIndex === 0} onClick={() => goTo(currentIndex - 1)}>
                <ChevronLeft size={16} aria-hidden="true" /> Oldingi
              </button>
              {currentIndex === questions.length - 1 ? (
                <button type="button" className="btn btn--primary" onClick={() => setShowReviewModal(true)}>
                  <Flag size={16} aria-hidden="true" /> Tekshirish va topshirish
                </button>
              ) : (
                <button type="button" className="btn btn--primary" onClick={() => goTo(currentIndex + 1)}>
                  Keyingi <ChevronRight size={16} aria-hidden="true" />
                </button>
              )}
              <button type="button" className="btn exam__grid-toggle" aria-expanded={showGrid} onClick={() => setShowGrid((v) => !v)}>
                <Grid3x3 size={16} aria-hidden="true" /> Savollar
              </button>
            </div>
          </main>

          {showGrid && <div className="exam__scrim" onClick={() => setShowGrid(false)} aria-hidden="true" />}
          <aside className="exam__side" data-open={showGrid || undefined} aria-label="Savollar jadvali">
            <div className="exam__side-head">
              <h2 className="t-small t-strong">Savollar</h2>
              <span className="t-xs t-muted"><span className="fig">{progressPercent}%</span> bajarildi</span>
              <button type="button" className="btn btn--ghost btn--sm exam__side-close" onClick={() => setShowGrid(false)}>Yopish</button>
            </div>
            {answerGrid((i) => { goTo(i); setShowGrid(false); }, true)}
            {legend}
            <button type="button" className="btn btn--primary btn--block btn-submit-exam" onClick={() => setShowReviewModal(true)} disabled={submitting}>
              <Flag size={16} aria-hidden="true" /> Imtihonni yakunlash
            </button>
            <p className="help">Javoblar serverga avtomatik saqlanadi. Sahifa yangilansa yoki internet uzilsa ham yo‘qolmaydi.</p>
          </aside>
        </div>
      )}

      <Modal open={showFlagged} onClose={() => setShowFlagged(false)} title={`Qayta ko‘rish uchun belgilangan (${counts.flagged})`} width="420px">
        {counts.flagged === 0 ? (
          <p className="t-muted">Belgilangan savol yo‘q. Savol yonidagi “Qayta ko‘rish”ni bosing.</p>
        ) : (
          <ul className="list-plain stack stack-sm">
            {questions.map((q, i) => (flags.has(q.id) ? (
              <li key={q.id}>
                <button type="button" className="menu__item" onClick={() => { goTo(i); setShowFlagged(false); }}>
                  {i + 1}-savol{isAnswered(q, answers[q.id]) ? '' : ' (javobsiz)'} <ChevronRight size={16} aria-hidden="true" style={{ marginLeft: 'auto' }} />
                </button>
              </li>
            ) : null))}
          </ul>
        )}
      </Modal>

      <Modal
        open={showErrorReport}
        onClose={() => setShowErrorReport(false)}
        title="Xato haqida xabar berish"
        width="460px"
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowErrorReport(false)}>Bekor qilish</button>
            <button type="button" className="btn btn--primary" onClick={submitErrorReport} disabled={isSubmittingReport || !reportMessage.trim()}>
              {isSubmittingReport ? 'Yuborilmoqda…' : 'Yuborish'}
            </button>
          </>
        )}
      >
        <div className="field">
          <label className="label" htmlFor="err-report">{currentQ ? `${currentIndex + 1}-savol: nima noto‘g‘ri?` : 'Nima noto‘g‘ri?'}</label>
          <textarea id="err-report" className="textarea" value={reportMessage} onChange={(e) => setReportMessage(e.target.value)} />
          <p className="help">Xabar administratorga savol raqami bilan boradi.</p>
        </div>
      </Modal>

      <Modal
        open={showExitConfirm}
        onClose={() => setShowExitConfirm(false)}
        title="Imtihondan chiqasizmi?"
        width="480px"
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowExitConfirm(false)}>Imtihonga qaytish</button>
            {isTimedByServer && <button type="button" className="btn" onClick={handleLeave} data-testid="leave-later">Keyinroq davom ettirish</button>}
            <button type="button" className="btn btn--danger" onClick={handleAbandon} data-testid="abandon">Urinishni bekor qilish</button>
          </>
        )}
      >
        <div className="stack stack-sm">
          {isTimedByServer && (
            <p>
              <strong>Keyinroq davom ettirish:</strong> javoblaringiz saqlangan. Shu testni qayta ochsangiz, qolgan joyingizdan davom etasiz.
              Vaqt to‘xtamaydi; muddat tugasa, saqlangan javoblar avtomatik baholanadi.
            </p>
          )}
          <p className="t-muted"><strong>Urinishni bekor qilish:</strong> bu urinish natijasiz yakunlanadi.</p>
        </div>
      </Modal>

      <Modal
        open={showReviewModal}
        onClose={() => setShowReviewModal(false)}
        title="Topshirishdan oldin tekshiring"
        width="640px"
        dismissible={!submitting}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowReviewModal(false)} disabled={submitting}>Davom etish</button>
            <button type="button" onClick={() => handleSubmit()} disabled={submitting} className="btn btn--primary btn-submit-exam" data-testid="confirm-submit">
              {submitting ? 'Yuborilmoqda…' : 'Topshirish'}
            </button>
          </>
        )}
      >
        <div className="stack">
          {examNotice?.tone === 'error' && <div className="notice notice--error" role="alert"><p>{examNotice.text}</p></div>}
          <dl className="stats">
            <div className="stat"><dt className="stat__label">Javob berilgan</dt><dd className="stat__value fig">{counts.answered}</dd></div>
            <div className="stat"><dt className="stat__label">Bo‘sh</dt><dd className="stat__value fig" data-testid="unanswered-count">{counts.unanswered}</dd></div>
            <div className="stat"><dt className="stat__label">Belgilangan</dt><dd className="stat__value fig">{counts.flagged}</dd></div>
            {timeLeft !== null && <div className="stat"><dt className="stat__label">Qolgan vaqt</dt><dd className="stat__value fig">{formatClock(timeLeft)}</dd></div>}
          </dl>
          {counts.unanswered > 0 && <p>Bo‘sh yoki belgilangan savolni ochish uchun raqamini bosing.</p>}
          {legend}
          {answerGrid((i) => { goTo(i); setShowReviewModal(false); }, false)}
          <p className="help">Topshirgandan keyin javoblarni o‘zgartirib bo‘lmaydi. Natija serverda hisoblanadi.</p>
        </div>
      </Modal>
    </div>
  );
}
