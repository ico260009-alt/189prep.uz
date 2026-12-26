// An answered question, read only: the options (or the typed answer) with the student's answer
// and the right one named in words, then the explanation. Used after an answer and in the summary.
import { CheckCircle, XCircle } from 'lucide-react';
import MathText from '../../MathText';
import { explanationOf, isChoice, letter, optionMarks, parseOptions, parseParts } from './text';

function Options({ question, lang }) {
  const ru = lang === 'ru';
  const { correct, chosen } = optionMarks(question);
  const listed = parseOptions(question.options);
  const options = question.questionType === 'true_false' && listed.length !== 2 ? (ru ? ['Верно', 'Неверно'] : ['To‘g‘ri', 'Noto‘g‘ri']) : listed;
  return (
    <ul className="list-plain exam__options">
      {options.map((opt, i) => {
        const right = correct.includes(i); const mine = chosen.includes(i);
        // While the key is sealed nothing is called wrong here.
        const wrong = mine && !right && !question.result?.locked;
        const note = right && mine ? (ru ? 'Ваш ответ, верно' : 'Javobingiz, to‘g‘ri') : right ? (ru ? 'Верный ответ' : 'To‘g‘ri javob') : mine ? (ru ? 'Ваш ответ' : 'Sizning javobingiz') : '';
        return (
          <li key={i} className={`option exam-option option--read ${right ? 'option--correct' : wrong ? 'option--wrong' : ''}`}>
            <span className="option__key" aria-hidden="true">{letter(i)}</span>
            <span className="option__text">
              <MathText>{String(opt)}</MathText>
              {note && (
                <span className="option__note">
                  {right ? <CheckCircle size={14} aria-hidden="true" /> : wrong ? <XCircle size={14} aria-hidden="true" /> : null}{note}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Typed({ question, lang }) {
  const ru = lang === 'ru';
  const r = question.result || {};
  const parts = question.questionType === 'multipart_ab';
  const show = (value) => {
    if (!parts) return <MathText>{String(value ?? '')}</MathText>;
    const p = parseParts(value);
    return <MathText>{`a) ${p.a || '–'}   b) ${p.b || '–'}`}</MathText>;
  };
  return (
    <dl className="typed-answer">
      {r.userAnswer !== undefined && r.userAnswer !== null && <div data-result={r.isCorrect ? 'correct' : 'wrong'}><dt>{ru ? 'Ваш ответ' : 'Sizning javobingiz'}</dt><dd>{show(r.userAnswer)}</dd></div>}
      {!r.isCorrect && !r.locked && r.correctAnswer && <div data-result="correct"><dt>{ru ? 'Верный ответ' : 'To‘g‘ri javob'}</dt><dd>{show(r.correctAnswer)}</dd></div>}
    </dl>
  );
}

export function AnswerMarks({ question, lang }) {
  return isChoice(question.questionType) || question.questionType === 'multi_select'
    ? <Options question={question} lang={lang} /> : <Typed question={question} lang={lang} />;
}

export function Explanation({ question, lang, headingRef, Heading = 'h2' }) {
  const ru = lang === 'ru';
  const text = explanationOf(question.result, lang);
  return (
    <section className="explanation stack-sm stack">
      <Heading ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="t-title">{ru ? 'Объяснение' : 'Izoh'}</Heading>
      {question.result?.locked
        ? <p className="t-muted">{ru ? 'Ответ и объяснение откроются, когда закончится экзамен с этим вопросом.' : 'Javob va izoh shu savol kirgan imtihon tugagach ochiladi.'}</p>
        : text
          ? (
            <>
              {text.other && <p className="t-xs t-muted">{ru ? 'Объяснение есть только на узбекском языке.' : 'Izoh faqat rus tilida bor.'}</p>}
              <div className="explanation__text"><MathText>{text.text}</MathText></div>
            </>
          )
          : <p className="t-muted">{ru ? 'К этому вопросу объяснения пока нет.' : 'Bu savolga izoh hali yozilmagan.'}</p>}
    </section>
  );
}

export function QuestionBody({ question, lang, id, className = '' }) {
  return (
    <>
      <div id={id} className={`question-text ${className}`}><MathText>{question.text}</MathText></div>
      {question.imageUrl && <img src={question.imageUrl} alt={lang === 'ru' ? 'Рисунок к вопросу' : 'Savolga rasm'} className="exam__q-img" loading="lazy" />}
    </>
  );
}
