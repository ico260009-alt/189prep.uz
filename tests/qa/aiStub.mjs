// Loaded into the API process with --import. Answers in place of the AI providers, so the
// app's own code around them can be tested without keys. It says nothing about the quality
// of real AI answers. A message containing "PROVIDER_FAIL" makes the provider fail.
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url || input);
  if (!url.startsWith('https://api.groq.com/')) return real(input, init);
  const { messages } = JSON.parse(init.body);
  const last = messages.at(-1).content;
  if (last.includes('PROVIDER_FAIL')) return new Response('{"error":{"message":"down"}}', { status: 500 });
  const sys = messages[0].content;
  const content = sys.includes('expert examiner')
    ? JSON.stringify({ score: '18', feedback: 'Sinov izohi', mistakes: [{ original: 'kitop', correction: 'kitob', explanation: 'imlo' }] })
    : sys.includes('AI Analyst') ? JSON.stringify({ analysis: 'Sinov tahlili' })
      : `Sinov javobi: ${last.slice(0, 60)} $x^2$`;
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
