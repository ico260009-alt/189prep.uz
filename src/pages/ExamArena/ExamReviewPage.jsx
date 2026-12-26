// /results/:sessionId: the stored result of one finished exam, any time later. Everything
// shown comes from POST /api/exam/review (the server checks that the session is the
// caller's and is completed).
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import ScoreReportModal from '../../components/exam/ScoreReportModal';
import { LoadingState, ErrorState } from '../../components/ui/States';
import { examApi } from '../../lib/examApiClient';
import { buildResult } from '../../lib/examLogic';
import { examErrorText } from '../../lib/examErrors';
import { translator } from '../../lib/i18n';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function ExamReviewPage({ user, lang = 'uz', onStartExam }) {
  const tx = translator(lang);
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let ignore = false;
    if (!UUID_RE.test(sessionId || '')) { setError({ status: 404 }); return undefined; }
    examApi.review(sessionId)
      .then((data) => { if (!ignore) setResult(buildResult({ ...data, sessionId }, { examSystem: data.session?.examSystem, subjectName: data.session?.title, testId: data.session?.testId })); })
      .catch((err) => { if (!ignore) setError(err); });
    return () => { ignore = true; };
  }, [sessionId]);

  if (error) {
    const title = error.status === 404 ? tx('Natija topilmadi', 'Результат не найден')
      : error.code === 'not_completed' ? tx('Bu imtihon hali yakunlanmagan', 'Этот экзамен ещё не завершён')
      : examErrorText(error, lang);
    return (
      <div className="exam-state">
        <ErrorState center title={title} onRetry={() => navigate('/results')} retryLabel={tx('Natijalarim', 'Мои результаты')} />
      </div>
    );
  }
  if (!result) return <div className="exam-state"><LoadingState label={tx('Natija yuklanmoqda…', 'Загружаем результат…')} /></div>;
  return (
    <ScoreReportModal
      result={result}
      user={user}
      lang={lang}
      celebrateOnOpen={false}
      onRestart={(testId) => (testId && onStartExam ? onStartExam(testId) : navigate('/mocks'))}
      onExit={() => navigate('/dashboard')}
      onHistory={() => navigate('/results')}
    />
  );
}
