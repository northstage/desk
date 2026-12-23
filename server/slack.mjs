// Display-time rendering of Slack markup. Stored text stays raw (a raw <@USERID> is what makes Slack send a real mention).
const EMOJI = {
  pray: '🙏', '+1': '👍', thumbsup: '👍', '-1': '👎', thumbsdown: '👎', white_check_mark: '✅', heavy_check_mark: '✔️', x: '❌', warning: '⚠️',
  slightly_smiling_face: '🙂', smile: '😄', smiley: '😃', grin: '😁', joy: '😂', wink: '😉', blush: '😊', thinking_face: '🤔', sweat_smile: '😅',
  heart: '❤️', tada: '🎉', rocket: '🚀', eyes: '👀', raised_hands: '🙌', clap: '👏', wave: '👋', ok_hand: '👌', muscle: '💪', fire: '🔥',
  sparkles: '✨', bulb: '💡', point_up: '☝️', point_right: '👉', question: '❓', exclamation: '❗', memo: '📝', lock: '🔒', key: '🔑',
  hourglass: '⌛', calendar: '📅', bug: '🐛', coffee: '☕', sob: '😭', cry: '😢', sweat: '😓', see_no_evil: '🙈', facepalm: '🤦', shrug: '🤷',
  slightly_frowning_face: '🙁', upside_down_face: '🙃', neutral_face: '😐', party_popper: '🎉', hugging_face: '🤗', crossed_fingers: '🤞',
};
const ID = /^[UW][A-Z0-9]{2,20}$/;
export const validSlackId = (s) => ID.test(String(s));

// text -> { text (readable Markdown), unknown: [user ids without a name] }
export function slackView(raw, users = {}) {
  const unknown = new Set();
  let t = String(raw ?? '')
    .replace(/<@([UW][A-Z0-9]+)(?:\|([^>]*))?>/g, (_, id, n) => {
      const name = n || users[id];
      if (name) return `@${name}`;
      unknown.add(id); return '@unknown-user';
    })
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, '@$1')
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^>]*))?>/g, (_, n) => n || '@group')
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1').replace(/<#[A-Z0-9]+>/g, '#channel')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '[$2]($1)')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/<mailto:([^|>]+)(?:\|([^>]+))?>/g, (_, a, l) => l || a)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/:([a-z0-9_+-]{1,40}):(?::skin-tone-\d:)?/g, (m, n) => EMOJI[n] || m);
  return { text: t, unknown: [...unknown] };
}
