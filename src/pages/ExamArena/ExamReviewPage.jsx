// /results/:sessionId: the stored result of one finished exam, any time later. Everything
// shown comes from POST /api/exam/review (the server checks that the session is the
// caller's and is completed).
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import ScoreReportModal from '../../components/exam/ScoreReportModal';
import { LoadingState, ErrorState } from '../../components/ui/States';
import { examApi } from '../../lib/examApiClient';
import { buildResult } from '../../lib/examLogic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function ExamReviewPage({ user, lang, onStartExam }) {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let ignore = false;
    if (!UUID_RE.test(sessionId || '')) { setError('Natija topilmadi'); return undefined; }
    examApi.review(sessionId)
      .then((data) => { if (!ignore) setResult(buildResult({ ...data, sessionId }, { examSystem: data.session?.examSystem, subjectName: data.session?.title, testId: data.session?.testId })); })
      .catch((err) => { if (!ignore) setError(err.status === 404 ? 'Natija topilmadi' : err.code === 'not_completed' ? 'Bu imtihon hali yakunlanmagan' : err.message); });
    return () => { ignore = true; };
  }, [sessionId]);

  if (error) {
    return (
      <div className="exam-state">
        <ErrorState center title={error} onRetry={() => navigate('/results')} retryLabel="Natijalarim" />
      </div>
    );
  }
  if (!result) return <div className="exam-state"><LoadingState label="Natija yuklanmoqda…" /></div>;
  return (
    <ScoreReportModal
      result={result}
      user={user}
      lang={lang}
      celebrateOnOpen={false}
      onRestart={(testId) => (testId && onStartExam ? onStartExam(testId) : navigate('/mocks'))}
      onExit={() => navigate('/results')}
      onHistory={() => navigate('/results')}
    />
  );
}
