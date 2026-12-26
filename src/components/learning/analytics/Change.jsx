// The difference from the previous equal period. A difference that chance alone often produces is
// not shown as growth or decline; without enough answers in both periods nothing is compared.
import { SOURCE } from './format';

export default function Change({ change, lang, withSource = false }) {
  const ru = lang === 'ru';
  if (!change) return <span className="t-muted">{ru ? 'мало данных' : 'ma’lumot yetarli emas'}</span>;
  const points = Math.round(change.delta * 100);
  const text = !change.clear || points === 0 ? (ru ? 'без явных изменений' : 'sezilarli o‘zgarish yo‘q')
    : ru ? `${points > 0 ? 'выше' : 'ниже'} на ${Math.abs(points)} п. п.` : `${Math.abs(points)} foizga ${points > 0 ? 'yuqori' : 'past'}`;
  return (
    <span className={change.clear && points !== 0 ? (points > 0 ? 'an-up' : 'an-down') : undefined}>
      {text}{withSource && <span className="t-muted"> ({SOURCE[change.source][ru ? 1 : 0].toLowerCase()})</span>}
    </span>
  );
}
