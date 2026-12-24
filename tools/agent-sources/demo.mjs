// Source contract (#172): print {"items":[{key,title,text,ref,link,person,fingerprint}],"cursor":...} on stdout. AGENT_CURSOR holds the last cursor.
console.log(JSON.stringify({ items: [{ key: 'demo-1', title: 'Question about backup retention', text: 'How long do we keep backups?', ref: 'demo-1' }], cursor: Date.now() }));
