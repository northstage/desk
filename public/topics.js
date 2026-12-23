// Topic icons: what an item is about (technology) and where it lives (source). Everything is read from content the item already carries.
const TECH = [
  ['shipping', 'Shipping', '📦', /\b(shipping|shipments?|shipped|ships|deliver(y|ies|ed)|parcels?|courier|tracking (number|link|code)|dhl|fedex|swiss post|customs)\b/i],
  ['k8s', 'Kubernetes', '⎈', /\b(k8s|kubernetes|kubectl|helm|kube-?[a-z]+|kustomize|argocd)\b/i],
  ['kyverno', 'Kyverno', '🔒', /\bkyverno\b/i],
  ['icinga', 'Icinga', '🛡', /\bicinga2?\b/i],
  ['docker', 'Docker', '🐳', /\b(docker(file)?|docker[- ]compose|containerd|podman)\b/i],
  ['linux', 'Linux', '🐧', /\b(linux|systemd|ubuntu|kernel|lxc)\b/i],
  ['debian', 'Debian', '<img src="/tech/debian.svg" alt="" height="16">', /\b(debian|apt|dpkg|sbuild|bookworm|trixie)\b/i],
  ['freebsd', 'FreeBSD', '😈', /\b(freebsd|poudriere|bhyve)\b/i],
  ['postgres', 'Postgres', '🐘', /\b(postgres(ql)?|psql|pgbouncer)\b/i],
  ['sql', 'SQL', '🗄', /\b(mysql|mariadb|sqlite|sql)\b/i],
  ['python', 'Python', '🐍', /\b(python|pytest|pip|django|flask)\b/i],
  ['node', 'Node', '🟩', /\b(node\.?js|npm|javascript|typescript|webpack)\b/i],
  ['go', 'Go', '🐹', /\b(golang|go (module|build|test))\b/i],
  ['rust', 'Rust', '🦀', /\b(rust(c|up)?|cargo (build|test|check|clippy))\b/i],
  ['terraform', 'Terraform', '🏗', /\b(terraform|opentofu|tofu|ansible)\b/i],
  ['git', 'Git', '⑂', /\b(git|gitlab|github|salsa|merge request|pull request|rebase)\b/i],
  ['observ', 'Monitoring', '📈', /\b(grafana|prometheus|loki|tempo|alertmanager|mimir)\b/i],
  ['secrets', 'Secrets', '🔑', /\b(bitwarden|bwclef|vaultwarden|sops|passkeys?|secrets? (service|manager))\b/i],
  ['ssh', 'SSH', '🔐', /\b(ssh|sshd|openssh)\b/i],
  ['tls', 'TLS', '🔏', /\b(tls|ssl|certificate|cert|acme|letsencrypt)\b/i],
  ['web', 'Web', '🌐', /\b(dns|caddy|nginx|apache|haproxy|cdn)\b/i],
  ['cloud', 'Cloud', '☁', /\b(aws|azure|gcp|s3|ec2|exoscale|cloudscale)\b/i],
  ['backup', 'Backup', '💾', /\b(backup|restic|borg|snapshot)\b/i],
  ['pdf', 'PDF', '📄', /\b(pdf)\b/i],
  ['mail', 'Mail', '✉', /\b(smtp|imap|dkim|spf|dmarc|postfix|mailbox)\b/i],
];
const NOT_TICKET = /^(UTF|SHA|ISO|CVE|RFC|TLS|AES|MD|HTTP|HTTPS|X|IPV|ASN|PEP|TCP|UDP)-/i;

const clipLabel = (s, n = 14) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function topicIcons(it, { card = false } = {}) {
  const head = [it.title, it.topic].filter(Boolean).join('\n');
  const mid = [(it.tags || []).join(' '), it.question, it.draft].filter(Boolean).join('\n');
  const tail = (it.messages || []).slice(-2).map((m) => m.text).filter(Boolean).join('\n');
  const text = [head, mid, tail].join('\n');
  const tech = [], src = [], seen = new Set();
  const add = (list, o) => { const k = o.kind + ':' + o.id; if (!seen.has(k)) { seen.add(k); list.push(o); } };
  // technology, ranked by where it shows: title/topic, then tags/question/draft, then the latest messages
  TECH.forEach(([id, label, glyph, re], i) => { const score = re.test(head) ? 3 : re.test(mid) ? 2 : re.test(tail) ? 1 : 0; if (score) add(tech, { kind: 'tech', id, label, glyph, score, i }); });
  tech.sort((x, y) => y.score - x.score || x.i - y.i);
  // where it lives
  if (it.source === 'slack' || /slack\.com\/archives|\bslack\b/i.test(it.link || '')) add(src, { kind: 'src', id: 'slack', label: 'Slack', glyph: '#', href: it.link || null });
  else { const m = text.match(/https?:\/\/[\w.-]*slack\.com\/archives\/[^\s)>\]]+/); if (m) add(src, { kind: 'src', id: 'slack', label: 'Slack', glyph: '#', href: m[0] }); }
  if (it.source === 'mail' || /^mailto:/i.test(it.link || '')) add(src, { kind: 'src', id: 'mail', label: 'Mail', glyph: '✉' });
  if (card) return [...tech, ...src.filter((o) => o.id === 'slack' || o.id === 'mail').slice(0, 1)].slice(0, 3);
  const keys = new Set();
  if (it.source === 'amux' && /^[A-Z][A-Z0-9]+-\d+$/.test(it.id || '')) keys.add(it.id);
  for (const m of text.matchAll(/(?<![\w/-])([A-Z][A-Z0-9]{1,9}-\d{1,6})(?![\w-])/g)) if (!NOT_TICKET.test(m[1])) keys.add(m[1]);
  [...keys].slice(0, 2).forEach((k) => add(src, { kind: 'src', id: 'ticket-' + k, label: k, glyph: '◫', text: true }));
  const mr = text.match(/(?<![\w])!(\d{1,6})\b/g);
  if (mr) add(src, { kind: 'src', id: 'mr', label: [...new Set(mr)].slice(0, 2).join(' '), glyph: '⑂', text: true });
  const gl = text.match(/https?:\/\/(?:docs|drive)\.google\.com\/[^\s)>\]]+/); if (gl) add(src, { kind: 'src', id: 'gdoc', label: 'Doc', glyph: '📝', href: gl[0] });
  const call = text.match(/https?:\/\/(?:meet\.google\.com|[\w.]*zoom\.us|teams\.microsoft\.com)\/[^\s)>\]]+/); if (call) add(src, { kind: 'src', id: 'call', label: 'Call', glyph: '📅', href: call[0] });
  return [...tech, ...src];
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeHref = (h) => (/^https:\/\//.test(h || '') ? h : null);
// html for a card (compact, max 4) or the detail (all, with links)
export function iconRow(it, { max = 3, links = false } = {}) {
  const card = !links, all = topicIcons(it, { card });
  if (!all.length) return '';
  const shown = card ? all.slice(0, max) : all.slice(0, 6), rest = card ? 0 : all.length - shown.length;
  const chip = (o) => {
    const inner = `<i>${o.glyph.startsWith('<') ? o.glyph : esc(o.glyph)}</i>${true ? '' : `<span class="lbl">${esc(clipLabel(o.label))}</span>`}`;
    const href = links ? safeHref(o.href) : null;
    const cls = `ic k-${o.kind} o`;
    return href ? `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(o.label)}">${inner}</a>` : `<span class="${cls}" title="${esc(o.label)}">${inner}</span>`;
  };
  const techs = shown.filter((o) => o.kind === 'tech'), srcs = shown.filter((o) => o.kind === 'src');
  return `<div class="icons">${techs.map(chip).join('')}${techs.length && srcs.length ? '<span class="isep"></span>' : ''}${srcs.map(chip).join('')}${rest > 0 ? `<span class="ic num o" title="${esc(all.slice(6).map((o) => o.label).join(', '))}">+${rest}</span>` : ''}</div>`;
}
