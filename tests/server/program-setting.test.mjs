// The setting that says who answers: Claude Code although the person is signed in with ChatGPT.
export const about = 'the setting that says who answers: Claude Code although ChatGPT is signed in';
export const programs = { use: 'claude' };

export default async function ({ call, signIn, check }) {
  await signIn();
  const model = (await call('GET', 'model?fresh=1')).data;
  check('with the setting on Claude Code, it answers although the person is signed in with ChatGPT', model.ok === true && model.program === 'claude' && model.settled === 'claude' && model.chatgpt.plan === true, JSON.stringify(model));
}
