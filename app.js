'use strict';
/* Vistoria em Campo — versão de teste de campo. Tudo fica gravado no aparelho (IndexedDB). */
const VERSAO = 'teste 0.2';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad2 = n => String(n).padStart(2, '0');
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dataCurta = d => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
const dataExtenso = d => `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;

/* ---------- banco local ---------- */
const DB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('vistoria', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('os', { keyPath: 'id' });
      d.createObjectStore('fotos', { keyPath: 'id' }).createIndex('os', 'osId');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), rq = fn(t.objectStore(store));
      t.oncomplete = () => res(rq && rq.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  };
  return {
    all: s => tx(s, 'readonly', o => o.getAll()),
    get: (s, k) => tx(s, 'readonly', o => o.get(k)),
    put: (s, v) => tx(s, 'readwrite', o => o.put(v)),
    del: (s, k) => tx(s, 'readwrite', o => o.delete(k)),
    fotosDe: id => tx('fotos', 'readonly', o => o.index('os').getAll(id)),
  };
})();

/* ---------- leitura do TXT da convocação ---------- */
const ACENTOS = { AGUAS: 'Águas', GOIAS: 'Goiás', BRASILIA: 'Brasília', GOIANIA: 'Goiânia', LUZIANIA: 'Luziânia', VALPARAISO: 'Valparaíso', ANAPOLIS: 'Anápolis', ANTONIO: 'Antônio', SAO: 'São', JOAO: 'João', ALEXANIA: 'Alexânia' };
function nomeCidade(s) {
  return String(s || '').trim().toLowerCase().split(/\s+/).map((w, i) => {
    if (i && /^(de|da|do|das|dos|e)$/.test(w)) return w;
    return ACENTOS[w.toUpperCase()] || (w.charAt(0).toUpperCase() + w.slice(1));
  }).join(' ');
}
function decodificar(buf) {
  const b = new Uint8Array(buf);
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { t = new TextDecoder('windows-1252').decode(b); }
  return t.replace(/\u0000/g, '').replace(/\r/g, '');
}
function lerTxt(t) {
  const g = (re, i = 1) => { const m = t.match(re); return m ? m[i].trim() : ''; };
  const numero = g(/Ordem de Servi\S+\s*-\s*([\d.\/]+)/);
  if (!numero) return null;
  const cid = t.match(/Cidade\/UF:\s*(.+?)\/([A-Za-z]{2})\s*$/m);
  const o = {
    id: uid(), criada: Date.now(), tipo: 'apartamento', status: 'nova', resp: {},
    numero, empresa: g(/Empresa\s*\.*:\s*(.+)/),
    atividade: g(/Atividade:\s*(\S+)/), atividadeDesc: g(/Atividade:\s*\S+\s*-\s*(.+)/),
    cliente: g(/Cliente\s*\.*:\s*[\d.\/-]+\s*-\s*(.+)/),
    matricula: g(/Matr\S+ RGI:\s*(\d+)/), cartorio: g(/Cart\S+:\s*(\d+)/),
    endereco: g(/^Endere[^.:\n]*\.:\s*(.+)$/m).replace(/\s+/g, ' '),
    cidade: cid ? nomeCidade(cid[1]) : '', uf: cid ? cid[2].toUpperCase() : '',
    cep: g(/^CEP\.*:\s*([\d.-]+)/m),
    dataOS: g(/Data da Ordem de Servi\S+?\.*:\s*(\d{2}\/\d{2}\/\d{4})/),
    prazoDias: parseInt(g(/Prazo de execu\S+?\.*:\s*(\d+)/), 10) || 0,
    contato: g(/Nome do contato\.*:\s*(.+)/), telefone: g(/Telefone contato:\s*(.+)/),
    agencia: g(/^Demandante:\s*(.+)$/m), correspondente: g(/Executado por:\s*[\d.\/-]+\s*(.+)/),
    descricao: g(/Descri\S+:\s*(.+)/), condominio: '', recado: '',
  };
  if (o.descricao === '...') o.descricao = '';
  return o;
}
function vencimento(o) {
  const m = (o.dataOS || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!m || !o.prazoDias) return null;
  const d = new Date(+m[3], +m[2] - 1, +m[1]);
  d.setDate(d.getDate() + o.prazoDias);
  return d;
}
function pillPrazo(o) {
  const v = vencimento(o);
  if (!v) return '';
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dias = Math.round((v - hoje) / 864e5);
  const cls = dias <= 1 ? 'bad' : dias <= 2 ? 'warn' : 'pend';
  const dm = `${pad2(v.getDate())}/${pad2(v.getMonth() + 1)}`;
  const txt = dias < 0 ? `Venceu ${dm}` : dias === 0 ? 'Vence hoje' : dias === 1 ? 'Vence amanhã' : `Vence ${dm}`;
  return `<span class="pill ${cls}">${txt}</span>`;
}

/* ---------- formulário de apartamento ---------- */
const PAD = ['Mínimo', 'Baixo', 'Normal/Baixo', 'Normal', 'Normal/Alto', 'Alto', 'Luxo'];
const CONS = ['Novo', 'Bom', 'Regular', 'Reparos simples', 'Reparos importantes', 'Ruim'];
const ESQ = ['Madeira', 'Vidro', 'Ferro/Aço', 'Alumínio'];
const PINT = ['PVA', 'Acrílica', 'Látex', 'Textura', 'Nenhuma'];
const REV = ['Piso a teto', 'Meia altura', 'Barra lisa', 'Nenhum'];
const PISO = ['Cerâmica', 'Porcelanato', 'Cimento liso', 'Outro'];
const INFRA = ['Água', 'Esgoto', 'Energia', 'Telefone', 'Pavimentação', 'Águas pluviais', 'Iluminação pública'];
const FORM = [
  { t: 'Unidade', fields: [
    { k: 'andar', q: 'Andar', type: 'nums', items: ['Andar'] },
    { k: 'cobertura', q: 'Apartamento de cobertura?', type: 'one', o: ['Não', 'Sim'], d: 'Não' },
    { k: 'posicao', q: 'Posição no prédio', type: 'one', o: ['Frente/Canto', 'Frente/Meio', 'Fundo/Canto', 'Fundo/Meio', 'Lateral'] },
    { k: 'ocupacao', q: 'Ocupação', type: 'one', o: ['Ocupado', 'Vago'] },
    { k: 'condominioValor', q: 'Valor do condomínio', hint: 'se o morador souber', type: 'text', ph: 'R$' }] },
  { t: 'Acabamentos', fields: [
    { k: 'pisoseco', q: 'Piso das áreas secas', hint: 'sala e quartos', type: 'one', o: PISO },
    { k: 'pisomolhado', q: 'Piso das áreas molhadas', hint: 'cozinha e banheiro', type: 'one', o: PISO },
    { k: 'revcoz', q: 'Revestimento da cozinha', type: 'one', o: REV },
    { k: 'revban', q: 'Revestimento do banheiro', type: 'one', o: REV },
    { k: 'portasint', q: 'Portas internas', type: 'one', o: ESQ },
    { k: 'portasext', q: 'Portas externas', type: 'one', o: ESQ },
    { k: 'janelas', q: 'Janelas', type: 'one', o: ESQ },
    { k: 'pintint', q: 'Pintura interna', type: 'one', o: PINT },
    { k: 'pintext', q: 'Pintura externa', type: 'one', o: PINT },
    { k: 'quadro', q: 'Quadro elétrico', hint: 'disjuntores', type: 'one', o: ['2', '3', '4', 'Mais de 4'] },
    { k: 'padrao', q: 'Padrão de acabamento', type: 'one', o: PAD },
    { k: 'conserv', q: 'Estado de conservação', type: 'one', o: CONS }] },
  { t: 'Cômodos', fields: [
    { k: 'divisao', q: 'Divisão interna', type: 'nums', items: ['Quartos', 'Salas', 'Cozinha', 'Banheiros sociais', 'Banheiros privativos', 'Lavabos', 'Área de serviço', 'Varanda/sacada', 'Banheiro de serviço', 'Quarto de empregada', 'Hall/circulação', 'Armários completos'] },
    { k: 'garagem', q: 'Garagem', type: 'nums', items: ['Vagas cobertas', 'Vagas descobertas'] },
    { k: 'compl', q: 'Complementares', type: 'nums', items: ['Ar-condicionado', 'Escaninho'] },
    { k: 'outro', q: 'Outro cômodo', hint: 'se não estiver na lista', type: 'text', ph: 'Ex.: 1 área gourmet' }] },
  { t: 'Prédio', copy: true, fields: [
    { k: 'predio', q: 'Números do prédio', type: 'nums', items: ['Pavimentos', 'Apartamentos por andar', 'Elevadores'] },
    { k: 'uso', q: 'Uso do prédio', type: 'one', o: ['Residencial', 'Comercial', 'Misto'] },
    { k: 'idade', q: 'Idade estimada', type: 'one', o: ['Até 2 anos', '2 a 5', '5 a 10', '10 a 20', 'Mais de 20'] },
    { k: 'ppadrao', q: 'Padrão do prédio', type: 'one', o: PAD },
    { k: 'pconserv', q: 'Conservação do prédio', type: 'one', o: CONS },
    { k: 'situacao', q: 'Situação na quadra', type: 'one', o: ['Meio de quadra', 'Esquina', 'Quadra inteira'] },
    { k: 'cota', q: 'Nível em relação à rua', type: 'one', o: ['Abaixo', 'Mesmo nível', 'Acima'] },
    { k: 'vista', q: 'Vista', type: 'one', o: ['Favorável', 'Sem influência', 'Desfavorável'], d: 'Sem influência' }] },
  { t: 'Condomínio', copy: true, fields: [
    { k: 'equip', q: 'O que o condomínio tem', hint: 'marque todos', type: 'many', o: ['Portaria/guarita', 'Equip. de segurança', 'Salão de festas', 'Playground', 'Piscina', 'Churrasqueira', 'Quadra', 'Sauna', 'Gerador', 'Aquecimento solar', 'Poço artesiano', 'Pilotis', 'Rede de gás', 'Água quente central'] },
    { k: 'infra', q: 'Infraestrutura da rua', hint: 'desmarque o que faltar', type: 'many', o: INFRA, d: INFRA }] },
  { t: 'Problemas', fields: [
    { k: 'grave', q: 'Viu problema grave?', hint: 'trinca, infiltração, recalque', type: 'one', o: ['Não', 'Sim'] },
    { k: 'descr', q: 'O que e onde', type: 'area', ph: 'Ex.: trinca com mancha de umidade sob a janela do quarto 2', showIf: r => r.grave === 'Sim' },
    { k: 'garantia', q: 'Pode ser aceito como garantia?', type: 'one', o: ['Sim', 'Não'] },
    { k: 'obs', q: 'Observações para o escritório', type: 'area', ph: 'Opcional' }] },
];
const CAMPOS_PREDIO = FORM.filter(s => s.copy).flatMap(s => s.fields.map(f => f.k));
function respPadrao() {
  const r = {};
  FORM.forEach(s => s.fields.forEach(f => {
    if (f.type === 'nums') r[f.k] = f.items.map(() => 0);
    else if (f.type === 'many') r[f.k] = (f.d || []).slice();
    else r[f.k] = f.d || '';
  }));
  return r;
}
const visivel = (f, r) => !f.showIf || f.showIf(r);
const obrig = (s, r) => s.fields.filter(f => f.type === 'one' && visivel(f, r));
const feitas = (s, r) => obrig(s, r).filter(f => r[f.k]);

/* ---------- fotos ---------- */
const CATS = [
  { id: 'fachada', n: 'Fachada' },
  { id: 'rua', n: 'Rua de acesso', hint: 'os dois sentidos' },
  { id: 'selfie', n: 'Selfie em frente ao imóvel', curto: 'Selfie', hint: 'fora do laudo', selfie: true },
  { id: 'ident', n: 'Identificação', hint: 'placa, número da porta' },
  { id: 'comum', n: 'Áreas comuns', hint: 'mínimo 2', comum: true },
  { id: 'sala', n: 'Sala' }, { id: 'quarto', n: 'Quartos' }, { id: 'banheiro', n: 'Banheiro' },
  { id: 'cozinha', n: 'Cozinha' }, { id: 'servico', n: 'Área de serviço' },
  { id: 'problema', n: 'Problema encontrado', curto: 'Problema' }, { id: 'outra', n: 'Outras' },
];
const cat = id => CATS.find(c => c.id === id) || CATS[CATS.length - 1];

let gps = null, gpsWatch = null;
function ligarGps() {
  if (gpsWatch != null || !navigator.geolocation) return;
  gpsWatch = navigator.geolocation.watchPosition(p => {
    gps = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() };
    pintarGps();
  }, () => pintarGps(), { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}
const textoGps = () => gps ? `GPS ±${Math.round(gps.acc)} m` : 'Sem GPS ainda';
const coordStr = g => `${Math.abs(g.lat).toFixed(8)}${g.lat < 0 ? 'S' : 'N'} ${Math.abs(g.lon).toFixed(8)}${g.lon < 0 ? 'W' : 'E'}`;
function pintarGps() {
  const a = $('#gpsline'); if (a) a.textContent = gps ? `${textoGps()} · ${coordStr(gps)}` : 'Aguardando o GPS. Fotos sem coordenadas ficam marcadas.';
  const b = $('#camgps'); if (b) b.textContent = textoGps();
}
function gms(v, pos, neg) {
  const a = Math.abs(v), g = Math.floor(a), mf = (a - g) * 60, m = Math.floor(mf), s = (mf - m) * 60;
  return `${v < 0 ? neg : pos} ${g}° ${pad2(m)}' ${s.toFixed(3).replace('.', ',')}"`;
}

/* movimento do aparelho no instante da foto */
const mov = [];
window.addEventListener('devicemotion', e => {
  const r = e.rotationRate || {}, a = e.acceleration || {};
  mov.push({ t: Date.now(), rot: Math.max(Math.abs(r.alpha || 0), Math.abs(r.beta || 0), Math.abs(r.gamma || 0)), acc: Math.hypot(a.x || 0, a.y || 0, a.z || 0) });
  if (mov.length > 240) mov.splice(0, 120);
});
function movimentoDesde(t0) {
  const j = mov.filter(m => m.t >= t0 - 150);
  if (!j.length) return null;
  return { rot: Math.max(...j.map(m => m.rot)), acc: Math.max(...j.map(m => m.acc)) };
}
const LIM_ROT = 45, LIM_ACC = 3, LIM_NITIDEZ = 26;

function nitidez(src, W, H, mascara) {
  const w = 800, h = Math.max(2, Math.round(800 * H / W)), c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h), hist = new Uint32Array(512);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  let n = 0;
  for (let y = 1; y < h - 1; y++) for (let xx = 1; xx < w - 1; xx++) {
    if (mascara && y > h * 0.55 && xx > w * 0.5) continue;
    const i = y * w + xx, m = Math.min(511, Math.round(Math.hypot(g[i + 1] - g[i - 1], g[i + w] - g[i - w])));
    hist[m]++; n++;
  }
  let acc = 0; const alvo = n * 0.99;
  for (let v = 0; v < 512; v++) { acc += hist[v]; if (acc >= alvo) return v; }
  return 0;
}
async function abrirImagem(blob) {
  if (window.createImageBitmap) { try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) { /* cai no <img> */ } }
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(blob); });
}
const paraBlob = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));

async function carimbarEGravar(blob, o, catId, extra = {}) {
  const img = await abrirImagem(blob);
  const iw = img.width || img.naturalWidth, ih = img.height || img.naturalHeight;
  const k = Math.min(1, 2000 / Math.max(iw, ih)), W = Math.round(iw * k), H = Math.round(ih * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, W, H);
  const nit = nitidez(c, W, H);
  const agora = new Date(), pos = gps ? { ...gps } : null;
  const linhas = [dataExtenso(agora), pos ? coordStr(pos) : 'sem coordenadas', [o.cidade, o.uf].filter(Boolean).join(' - ')].filter(Boolean);
  let fs = Math.round(Math.max(W, H) * 0.028);
  x.font = `600 ${fs}px system-ui, Roboto, sans-serif`;
  const larg = Math.max(...linhas.map(l => x.measureText(l).width));
  if (larg > W * 0.9) { fs = Math.floor(fs * W * 0.9 / larg); x.font = `600 ${fs}px system-ui, Roboto, sans-serif`; }
  x.textAlign = 'right'; x.textBaseline = 'bottom'; x.lineJoin = 'round';
  const m = Math.round(fs * 0.6);
  linhas.forEach((l, i) => {
    const y = H - m - (linhas.length - 1 - i) * fs * 1.22;
    x.lineWidth = Math.max(2, fs * 0.16); x.strokeStyle = 'rgba(0,0,0,.6)'; x.strokeText(l, W - m, y);
    x.fillStyle = '#fff'; x.fillText(l, W - m, y);
  });
  const tc = document.createElement('canvas'), tk = 240 / Math.max(W, H);
  tc.width = Math.round(W * tk); tc.height = Math.round(H * tk); tc.getContext('2d').drawImage(c, 0, 0, tc.width, tc.height);
  const mv = extra.mov || null;
  const motivos = [];
  if (mv && (mv.rot > LIM_ROT || mv.acc > LIM_ACC)) motivos.push('aparelho em movimento');
  if (nit < LIM_NITIDEZ) motivos.push('imagem sem nitidez');
  const f = {
    id: uid(), osId: o.id, cat: catId, t: agora.getTime(), lat: pos && pos.lat, lon: pos && pos.lon, acc: pos && pos.acc,
    w: W, h: H, nitidez: nit, mov: mv, suspeita: motivos.join(' e '), semGps: !pos,
    blob: await paraBlob(c, 0.86), thumb: await paraBlob(tc, 0.7),
  };
  await DB.put('fotos', f);
  if (img.close) img.close();
  return f;
}

/* ---------- estado e navegação ---------- */
const S = { view: 'list', os: null, sec: 0, fotos: [], modo: localStorage.getItem('modoFoto') || 'app', urls: [] };
const app = $('#app');
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); }
async function salvarOS() { S.os.alterada = Date.now(); await DB.put('os', S.os); }
async function ir(view, id) {
  if (id) { S.os = await DB.get('os', id); if (!S.os.resp || !Object.keys(S.os.resp).length) S.os.resp = respPadrao(); }
  if (S.os && view !== 'list') S.fotos = (await DB.fotosDe(S.os.id)).sort((a, b) => a.t - b.t);
  S.view = view;
  if (view === 'fotos') ligarGps();
  await pintar();
  window.scrollTo(0, 0);
}
function limparUrls() { S.urls.forEach(u => URL.revokeObjectURL(u)); S.urls = []; }
const url = b => { const u = URL.createObjectURL(b); S.urls.push(u); return u; };
const bar = (titulo, sub, voltar) => `<div class="appbar">${voltar ? `<button class="back" data-ir="${voltar}" aria-label="Voltar">‹</button>` : ''}<div style="min-width:0"><h2>${esc(titulo)}</h2><div class="sub">${esc(sub || '')}</div></div></div>`;
const curtoOS = o => { const m = (o.numero || '').match(/(\d{6,})\s*\//); return m ? m[1].replace(/^0+/, '') : (o.numero || 'sem número'); };
const rotTipo = t => ({ apartamento: 'Apartamento', casa: 'Casa', lote: 'Lote' }[t] || t);

async function pintar() {
  limparUrls();
  const v = S.view;
  if (v === 'list') return pintarLista();
  if (v === 'os') return pintarOS();
  if (v === 'editar') return pintarEditar();
  if (v === 'form') return pintarForm();
  if (v === 'fotos') return pintarFotos();
  if (v === 'revisao') return pintarRevisao();
}

/* ---------- lista ---------- */
async function pintarLista() {
  const todas = (await DB.all('os')).sort((a, b) => (vencimento(a) || 9e15) - (vencimento(b) || 9e15));
  const abertas = todas.filter(o => o.status !== 'concluida'), feitasL = todas.filter(o => o.status === 'concluida');
  const cartao = o => `<button class="card" data-abrir="${o.id}"><div class="body">
    <div class="top"><span class="os">OS …${esc(curtoOS(o))}</span><span class="tipo">${esc(rotTipo(o.tipo))}</span></div>
    <h3>${esc(o.endereco || 'Endereço a completar')}</h3><div class="addr">${esc([o.cidade, o.uf].filter(Boolean).join(' - '))}</div>
    <div class="meta">${o.status === 'concluida' ? '<span class="pill ok">Concluída</span>' : pillPrazo(o) + `<span class="pill pend">${o.status === 'andamento' ? 'Em andamento' : 'Não iniciada'}</span>`}</div>
  </div><span class="chev">›</span></button>`;
  app.innerHTML = bar('Minhas vistorias', `${abertas.length} a fazer · ${VERSAO}`) + `<div class="screen">
    <div class="rowbtns"><button class="add" id="importar">Importar OS (arquivo TXT)</button><button class="sbtn" id="manual">Nova OS em branco</button>${S.instalar ? '<button class="sbtn" id="instalar">Instalar na tela inicial</button>' : ''}</div>
    ${todas.length ? '' : '<div class="empty"><b>Nenhuma OS no aparelho</b>Abra o e-mail da convocação, salve o anexo TXT e toque em Importar OS. Dá para escolher vários de uma vez.</div>'}
    ${abertas.length ? '<div class="sectlabel">A fazer</div>' + abertas.map(cartao).join('') : ''}
    ${feitasL.length ? '<div class="sectlabel">Concluídas</div>' + feitasL.map(cartao).join('') : ''}
    <p class="hint">Tudo fica gravado só neste aparelho. Depois de concluir, envie o pacote ao escritório antes de limpar os dados do navegador.</p></div>`;
}
async function importarArquivos(files) {
  let ok = 0, rep = 0, ruim = 0;
  const existentes = await DB.all('os');
  for (const f of files) {
    const o = lerTxt(decodificar(await f.arrayBuffer()));
    if (!o) { ruim++; continue; }
    if (existentes.some(e => e.numero === o.numero)) { rep++; continue; }
    o.resp = respPadrao(); await DB.put('os', o); existentes.push(o); ok++;
  }
  toast([ok && `${ok} OS importada${ok > 1 ? 's' : ''}`, rep && `${rep} já estava${rep > 1 ? 'm' : ''} no aparelho`, ruim && `${ruim} arquivo${ruim > 1 ? 's' : ''} não reconhecido${ruim > 1 ? 's' : ''}`].filter(Boolean).join(' · ') || 'Nenhum arquivo');
  pintar();
}

/* ---------- OS ---------- */
function progresso(o) {
  const tot = FORM.reduce((n, s) => n + obrig(s, o.resp).length, 0), ok = FORM.reduce((n, s) => n + feitas(s, o.resp).length, 0);
  return { tot, ok };
}
function contasFotos(fotos) {
  const boas = fotos.filter(f => !f.suspeita);
  const laudo = boas.filter(f => !cat(f.cat).selfie).length, comum = boas.filter(f => cat(f.cat).comum).length;
  const susp = fotos.filter(f => f.suspeita).length, semGps = fotos.filter(f => f.semGps).length;
  const falta = [];
  if (laudo < 6) falta.push(`${6 - laudo} para o mínimo de 6`);
  if (comum < 2) falta.push(`${2 - comum} de área comum`);
  if (susp) falta.push(`${susp} para conferir`);
  return { total: fotos.length, ok: !falta.length, falta, semGps };
}
function pintarOS() {
  const o = S.os, p = progresso(o), cf = contasFotos(S.fotos), tel = (o.telefone || '').replace(/\D/g, '');
  const mapa = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([o.endereco, o.cidade, o.uf, o.cep].filter(Boolean).join(', '));
  app.innerHTML = bar(`OS …${curtoOS(o)}`, `${rotTipo(o.tipo)}${o.atividade ? ' · ' + o.atividade : ''}`, 'list') + `<div class="screen">
    <div class="meta" style="margin:0 0 10px">${pillPrazo(o)}${o.status === 'concluida' ? '<span class="pill ok">Concluída</span>' : ''}</div>
    <div class="hero">
      <div class="kv"><div class="k">Contato</div><div class="v">${esc(o.contato || '—')}${tel ? ` · <a href="tel:${tel}">${esc(o.telefone)}</a> · <a href="https://wa.me/55${tel}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div></div>
      <div class="kv"><div class="k">Cliente</div><div class="v">${esc(o.cliente || '—')}</div></div>
      <div class="kv"><div class="k">Endereço</div><div class="v">${esc(o.endereco || '—')}<br>${esc([o.cidade, o.uf].filter(Boolean).join(' - '))}${o.cep ? ' · ' + esc(o.cep) : ''}<br><a href="${mapa}" target="_blank" rel="noopener">Abrir no mapa</a></div></div>
      ${o.condominio ? `<div class="kv"><div class="k">Condomínio</div><div class="v">${esc(o.condominio)}</div></div>` : ''}
      <div class="kv"><div class="k">Matrícula</div><div class="v">${esc(o.matricula || '—')}</div></div>
      ${o.correspondente ? `<div class="kv"><div class="k">Corresp.</div><div class="v">${esc(o.correspondente)}</div></div>` : ''}
      ${o.recado ? `<div class="kv"><div class="k">Recado</div><div class="v">${esc(o.recado)}</div></div>` : ''}
    </div>
    <div class="steps">
      <button class="step ${p.ok === p.tot ? 'full' : ''}" data-ir="form"><span class="n">1</span><span><b>Formulário</b><small>${p.ok} de ${p.tot} respostas</small></span></button>
      <button class="step ${cf.ok ? 'full' : ''}" data-ir="fotos"><span class="n">2</span><span><b>Fotos</b><small>${cf.total} foto${cf.total === 1 ? '' : 's'}${cf.ok ? ' · mínimo atendido' : ' · falta ' + cf.falta.join(', ')}</small></span></button>
      <button class="step" data-ir="revisao"><span class="n">3</span><span><b>Revisar e enviar</b><small>Confere o que falta e monta o pacote do escritório</small></span></button>
    </div>
    <div class="rowbtns"><button class="sbtn" data-ir="editar">Corrigir dados da OS</button><button class="sbtn danger" id="excluir">Excluir OS</button></div>
  </div>`;
}
function pintarEditar() {
  const o = S.os, c = (k, rot, tipo = 'text') => `<label class="f" for="e-${k}">${rot}</label><input type="${tipo}" id="e-${k}" data-campo="${k}" value="${esc(o[k] || '')}">`;
  app.innerHTML = bar('Dados da OS', 'Corrija o que veio incompleto no TXT', 'os') + `<div class="screen">
    <label class="f" for="e-tipo">Tipo de imóvel</label>
    <select id="e-tipo" data-campo="tipo"><option value="apartamento">Apartamento</option><option value="casa" disabled>Casa (em breve)</option><option value="lote" disabled>Lote (em breve)</option></select>
    ${c('numero', 'Número da OS')}${c('endereco', 'Endereço')}${c('condominio', 'Nome do condomínio')}${c('cidade', 'Cidade (vai no carimbo da foto)')}${c('uf', 'UF')}${c('cep', 'CEP')}
    ${c('contato', 'Nome do contato')}${c('telefone', 'Telefone do contato', 'tel')}${c('cliente', 'Cliente')}${c('matricula', 'Matrícula')}${c('dataOS', 'Data da OS (dd/mm/aaaa)')}
    <label class="f" for="e-recado">Recado do escritório</label><textarea id="e-recado" data-campo="recado">${esc(o.recado || '')}</textarea>
  </div><div class="bottombar"><div><button class="btn primary" data-ir="os">Pronto</button></div></div>`;
  $('#e-tipo').value = o.tipo;
}

/* ---------- formulário ---------- */
function htmlCampo(f, r) {
  if (!visivel(f, r)) return '';
  const h = f.hint ? `<small>${esc(f.hint)}</small>` : '';
  if (f.type === 'one' || f.type === 'many') {
    const on = o => f.type === 'one' ? r[f.k] === o : (r[f.k] || []).includes(o);
    return `<div class="qblock"><div class="q">${esc(f.q)}${h}</div><div class="opts">${f.o.map(o => `<button class="opt" data-k="${f.k}" data-o="${esc(o)}" aria-pressed="${on(o)}">${esc(o)}</button>`).join('')}</div></div>`;
  }
  if (f.type === 'nums') {
    const v = r[f.k] || [];
    let extra = '';
    if (f.k === 'predio') extra = `<div class="derived">Unidades no prédio: <b>${v[0] && v[1] ? v[0] * v[1] : '—'}</b></div>`;
    return `<div class="qblock">${f.items.length > 1 ? `<div class="q">${esc(f.q)}</div>` : ''}<div class="numgrid">${f.items.map((nm, i) => `<div class="num ${v[i] > 0 ? 'on' : ''}"><span class="nm">${esc(nm)}</span><button data-k="${f.k}" data-i="${i}" data-d="-1" aria-label="Menos ${esc(nm)}">−</button><span class="val">${v[i] || 0}</span><button data-k="${f.k}" data-i="${i}" data-d="1" aria-label="Mais ${esc(nm)}">+</button></div>`).join('')}</div>${extra}</div>`;
  }
  if (f.type === 'text') return `<div class="qblock"><div class="q"><label for="i-${f.k}">${esc(f.q)}</label>${h}</div><input type="text" id="i-${f.k}" data-k="${f.k}" placeholder="${esc(f.ph || '')}" value="${esc(r[f.k] || '')}"></div>`;
  return `<div class="qblock"><div class="q"><label for="i-${f.k}">${esc(f.q)}</label></div><textarea id="i-${f.k}" data-k="${f.k}" placeholder="${esc(f.ph || '')}">${esc(r[f.k] || '')}</textarea></div>`;
}
async function fontesCopia() {
  const todas = await DB.all('os');
  return todas.filter(x => x.id !== S.os.id && x.resp && x.resp.predio && (x.resp.predio[0] || x.resp.uso)).sort((a, b) => (b.alterada || 0) - (a.alterada || 0)).slice(0, 3);
}
async function pintarForm(manter) {
  const o = S.os, r = o.resp, s = FORM[S.sec], y = window.scrollY, p = progresso(o);
  const fontes = s.copy ? await fontesCopia() : [];
  app.innerHTML = bar(s.t, `OS …${curtoOS(o)} · salvo a cada toque`, 'os') +
    `<div class="secnav">${FORM.map((x, i) => `<button data-sec="${i}" aria-current="${i === S.sec}" class="${feitas(x, r).length === obrig(x, r).length ? 'full' : ''}">${x.t}</button>`).join('')}</div>
    <div class="screen"><div class="track"><div class="fill" style="width:${p.ok / p.tot * 100}%"></div></div><div class="plab"><span>${p.ok} de ${p.tot} respostas</span><span>${Math.round(p.ok / p.tot * 100)}%</span></div>
    ${fontes.map(x => `<button class="copyprev" data-copiar="${x.id}">Copiar Prédio e Condomínio de: ${esc(x.endereco || 'OS …' + curtoOS(x))}</button>`).join('')}
    ${s.fields.map(f => htmlCampo(f, r)).join('')}</div>
    <div class="bottombar"><div>${S.sec ? '<button class="btn ghost" id="antes">Anterior</button>' : ''}<button class="btn primary" id="depois">${S.sec === FORM.length - 1 ? 'Ir para as fotos' : 'Próximo: ' + FORM[S.sec + 1].t}</button></div></div>`;
  window.scrollTo(0, manter ? y : 0);
  const cur = app.querySelector('.secnav [aria-current="true"]'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
}

/* ---------- fotos ---------- */
function pintarFotos() {
  const o = S.os, cf = contasFotos(S.fotos);
  app.innerHTML = bar('Fotos', `${cf.total} foto${cf.total === 1 ? '' : 's'} · ${cf.ok ? 'mínimo atendido' : 'falta ' + cf.falta.join(', ')}`, 'os') + `<div class="screen">
    <div class="modebar"><button data-modo="app" aria-pressed="${S.modo === 'app'}">Câmera do app (rápida)</button><button data-modo="aparelho" aria-pressed="${S.modo === 'aparelho'}">Câmera do aparelho</button></div>
    <div class="gpsline" id="gpsline"></div>
    ${CATS.map(c => { const fs = S.fotos.filter(f => f.cat === c.id); return `<div class="prow"><div class="head"><span class="nm">${esc(c.n)}${c.hint ? ` <small>· ${esc(c.hint)}</small>` : ''}</span><button class="add" data-foto="${c.id}">+ Foto</button></div><div class="thumbs">${fs.map(f => `<button class="th ${f.suspeita ? 'flag' : ''}" data-ver="${f.id}" aria-label="Ver foto"><img src="${url(f.thumb)}" alt="">${f.suspeita ? '<span class="tag">conferir</span>' : ''}</button>`).join('')}</div></div>`; }).join('')}
    <p class="hint">Carimbo: ${esc(dataExtenso(new Date()))} · coordenadas · ${esc([o.cidade, o.uf].filter(Boolean).join(' - ') || 'cidade não informada (corrija nos dados da OS)')}</p>
  </div><div class="bottombar"><div><button class="btn ghost" data-ir="form">Formulário</button><button class="btn primary" data-ir="revisao">Revisar e enviar</button></div></div>`;
  pintarGps();
}
function verFoto(id) {
  const f = S.fotos.find(x => x.id === id); if (!f) return;
  const v = $('#viewer'), u = URL.createObjectURL(f.blob);
  v.innerHTML = `<img src="${u}" alt="Foto ampliada">${f.suspeita ? `<div class="vnote">Marcada para conferir: ${esc(f.suspeita)}.</div>` : ''}${f.semGps ? '<div class="vnote">Foto sem coordenadas.</div>' : ''}
    <div class="vbar">${f.suspeita ? '<button data-v="boa">Está boa</button>' : ''}<button data-v="excluir">Excluir</button><button data-v="fechar">Fechar</button></div>`;
  v.hidden = false;
  v.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.v === 'boa') { f.suspeita = ''; await DB.put('fotos', f); }
    if (b.dataset.v === 'excluir') { await DB.del('fotos', f.id); S.fotos = S.fotos.filter(x => x.id !== f.id); }
    URL.revokeObjectURL(u); v.hidden = true; v.innerHTML = ''; pintar();
  };
}
async function novaFoto(blob, catId, extra) {
  try {
    const f = await carimbarEGravar(blob, S.os, catId, extra);
    S.fotos.push(f);
    if (S.os.status === 'nova') { S.os.status = 'andamento'; await salvarOS(); }
    return f;
  } catch (e) { console.error(e); toast('Não consegui gravar a foto. Tente de novo.'); return null; }
}

/* câmera dentro do app */
const cam = { stream: null, ic: null, cat: 'fachada', frente: false, fila: Promise.resolve() };
async function abrirCamera(catId) {
  cam.cat = catId; cam.frente = !!cat(catId).selfie;
  ligarGps();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('Este navegador não abre a câmera no app. Use a câmera do aparelho.'); return; }
  try { await iniciarStream(); } catch (e) { console.error(e); toast('Sem acesso à câmera. Autorize ou use a câmera do aparelho.'); return; }
  $('#cam').hidden = false; pintarCam();
}
async function iniciarStream() {
  pararStream();
  cam.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: cam.frente ? 'user' : { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
  const v = $('#video'); v.srcObject = cam.stream; await v.play().catch(() => {});
  const tr = cam.stream.getVideoTracks()[0];
  cam.ic = window.ImageCapture ? new ImageCapture(tr) : null;
}
function pararStream() { if (cam.stream) cam.stream.getTracks().forEach(t => t.stop()); cam.stream = null; cam.ic = null; }
function pintarCam() {
  $('#camcats').innerHTML = CATS.map(c => { const n = S.fotos.filter(f => f.cat === c.id).length; return `<button data-cat="${c.id}" aria-pressed="${c.id === cam.cat}">${esc(c.curto || c.n)}${n ? ' · ' + n : ''}</button>`; }).join('');
  const sel = $('#camcats [aria-pressed="true"]'); if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'center' });
  $('#camcount').textContent = `${S.fotos.length} foto${S.fotos.length === 1 ? '' : 's'}`;
  pintarGps();
}
async function disparar() {
  if (!cam.stream) return;
  const t0 = Date.now(), catId = cam.cat, fl = $('#flash');
  fl.classList.add('on'); setTimeout(() => fl.classList.remove('on'), 60);
  let blob = null;
  if (cam.ic) { try { blob = await cam.ic.takePhoto(); } catch (e) { blob = null; } }
  if (!blob) {
    const v = $('#video'), c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    if (!c.width) { toast('A câmera ainda não está pronta.'); return; }
    c.getContext('2d').drawImage(v, 0, 0); blob = await paraBlob(c, 0.92);
  }
  const mv = movimentoDesde(t0);
  cam.fila = cam.fila.then(async () => {
    const f = await novaFoto(blob, catId, { mov: mv });
    if (f) { $('#camlast').textContent = f.suspeita ? 'Conferir a última' : 'Gravada'; pintarCam(); }
  });
}
async function fecharCamera() { pararStream(); $('#cam').hidden = true; await cam.fila; pintar(); }

/* ---------- revisão e envio ---------- */
function pendencias() {
  const o = S.os, r = o.resp, pend = FORM.map(s => [s.t, obrig(s, r).length - feitas(s, r).length]).filter(x => x[1] > 0), cf = contasFotos(S.fotos);
  const comodos = (r.divisao || []).slice(0, 2).reduce((a, b) => a + b, 0);
  return { pend, cf, semComodos: !comodos, semDescr: r.grave === 'Sim' && !String(r.descr || '').trim() };
}
function pintarRevisao() {
  const o = S.os, { pend, cf, semComodos, semDescr } = pendencias();
  const row = (ok, t, d) => `<div class="chk ${ok ? 'ok' : 'no'}"><span class="ic">${ok ? '✓' : '!'}</span><div>${t}<small>${esc(d)}</small></div></div>`;
  const tudo = !pend.length && cf.ok && !semComodos && !semDescr;
  app.innerHTML = bar('Revisão', `OS …${curtoOS(o)}`, 'os') + `<div class="screen">
    ${row(!pend.length, 'Formulário', pend.length ? 'Falta responder: ' + pend.map(x => `${x[0]} (${x[1]})`).join(', ') : 'Todas as respostas preenchidas')}
    ${row(!semComodos, 'Cômodos', semComodos ? 'Nenhum quarto ou sala informado' : 'Divisão interna informada')}
    ${row(cf.ok, 'Fotos', cf.ok ? `${cf.total} fotos, mínimo atendido` : 'Falta: ' + cf.falta.join(', '))}
    ${row(!cf.semGps, 'Coordenadas', cf.semGps ? `${cf.semGps} foto${cf.semGps > 1 ? 's' : ''} sem coordenadas` : 'Todas as fotos têm coordenadas')}
    ${row(!semDescr, 'Problemas', semDescr ? 'Marcou problema grave e não descreveu' : (o.resp.grave === 'Sim' ? 'Problema descrito' : 'Nenhum problema grave marcado'))}
    <div class="box"><b>Pacote para o escritório</b><br>Fotos carimbadas e um resumo em texto com as respostas e as coordenadas em graus, minutos e segundos.
      <div class="rowbtns"><button class="add" id="compartilhar">Enviar por WhatsApp ou e-mail</button><button class="sbtn" id="baixar">Baixar pacote (.zip)</button></div>
      <span class="hint">O envio usa a internet. Se estiver sem sinal, conclua agora e envie depois: nada se perde.</span></div>
  </div><div class="bottombar"><div><button class="btn primary" id="concluir">${o.status === 'concluida' ? 'Reabrir vistoria' : tudo ? 'Concluir vistoria' : 'Concluir mesmo assim'}</button></div></div>`;
}
function resumo() {
  const o = S.os, r = o.resp, L = [];
  const ref = S.fotos.find(f => f.cat === 'fachada' && !f.semGps) || S.fotos.find(f => !f.semGps);
  const dv = S.fotos.length ? new Date(S.fotos[0].t) : new Date();
  L.push('VISTORIA ' + rotTipo(o.tipo).toUpperCase(), '');
  L.push(`OS: ${o.numero || ''}`, `Empresa: ${o.empresa || ''}`, `Atividade: ${[o.atividade, o.atividadeDesc].filter(Boolean).join(' - ')}`, `Cliente: ${o.cliente || ''}`, `Contato: ${[o.contato, o.telefone].filter(Boolean).join(' - ')}`);
  L.push(`Endereço: ${o.endereco || ''}`, `Condomínio: ${o.condominio || ''}`, `Cidade/UF: ${[o.cidade, o.uf].filter(Boolean).join('/')}`, `CEP: ${o.cep || ''}`, `Matrícula: ${o.matricula || ''}`, '');
  L.push(`Data da vistoria: ${dataCurta(dv)}`);
  if (ref) L.push(`Latitude: ${gms(ref.lat, 'Norte', 'Sul')}`, `Longitude: ${gms(ref.lon, 'Leste', 'Oeste')}`, `Decimal: ${ref.lat.toFixed(8)}, ${ref.lon.toFixed(8)} (precisão ±${Math.round(ref.acc || 0)} m)`);
  else L.push('Coordenadas: nenhuma foto com GPS');
  FORM.forEach(s => {
    L.push('', `== ${s.t.toUpperCase()} ==`);
    s.fields.forEach(f => {
      if (!visivel(f, r)) return;
      const v = r[f.k];
      if (f.type === 'nums') {
        if (f.items.length > 1 && !v.some(Boolean)) L.push(`${f.q}: nada informado`);
        f.items.forEach((nm, i) => { if (f.items.length === 1 || v[i]) L.push(`${nm}: ${v[i] || 0}`); });
        if (f.k === 'predio' && v[0] && v[1]) L.push(`Unidades no prédio: ${v[0] * v[1]}`);
      } else if (f.type === 'many') L.push(`${f.q}: ${(v || []).join(', ') || 'nenhum'}`);
      else if (v) L.push(`${f.q}: ${v}`);
      else if (f.type === 'one') L.push(`${f.q}: (não respondido)`);
    });
  });
  L.push('', '== FOTOS ==');
  CATS.forEach(c => { const n = S.fotos.filter(f => f.cat === c.id).length; if (n) L.push(`${c.n}: ${n}`); });
  L.push(`Total: ${S.fotos.length}`, '', `Gerado pelo app Vistoria em Campo (${VERSAO}) em ${dataCurta(new Date())}`);
  return L.join('\r\n');
}
function arquivos() {
  const o = S.os, base = `OS${curtoOS(o)}`, cont = {};
  const fs = S.fotos.map((f, i) => {
    cont[f.cat] = (cont[f.cat] || 0) + 1;
    return new File([f.blob], `${base}_${pad2(i + 1)}_${f.cat}${cont[f.cat] > 1 ? cont[f.cat] : ''}.jpg`, { type: 'image/jpeg', lastModified: f.t });
  });
  fs.push(new File(['\ufeff' + resumo()], `${base}_resumo.txt`, { type: 'text/plain' }));
  return fs;
}
/* zip sem compressão (as fotos já são JPEG) */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u => { let c = ~0; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
async function zipar(files) {
  const partes = [], central = []; let off = 0;
  const enc = new TextEncoder();
  for (const f of files) {
    const dados = new Uint8Array(await f.arrayBuffer()), nome = enc.encode(f.name), crc = crc32(dados);
    const d = new Date(f.lastModified || Date.now()), hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dia = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const cab = new DataView(new ArrayBuffer(30));
    cab.setUint32(0, 0x04034b50, true); cab.setUint16(4, 20, true); cab.setUint16(6, 0x0800, true); cab.setUint16(8, 0, true); cab.setUint16(10, hora, true); cab.setUint16(12, dia, true);
    cab.setUint32(14, crc, true); cab.setUint32(18, dados.length, true); cab.setUint32(22, dados.length, true); cab.setUint16(26, nome.length, true); cab.setUint16(28, 0, true);
    partes.push(cab, nome, dados);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true); cen.setUint16(12, hora, true); cen.setUint16(14, dia, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, dados.length, true); cen.setUint32(24, dados.length, true); cen.setUint16(28, nome.length, true); cen.setUint32(42, off, true);
    central.push(cen, nome);
    off += 30 + nome.length + dados.length;
  }
  const tamCentral = central.reduce((n, p) => n + p.byteLength, 0), fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, files.length, true); fim.setUint16(10, files.length, true); fim.setUint32(12, tamCentral, true); fim.setUint32(16, off, true);
  return new Blob([...partes, ...central, fim], { type: 'application/zip' });
}
async function compartilhar() {
  const fs = arquivos(), o = S.os, dados = { files: fs, title: `Vistoria OS ${o.numero}`, text: `Vistoria OS ${o.numero} - ${o.endereco || ''}` };
  if (navigator.canShare && navigator.canShare({ files: fs })) {
    try { await navigator.share(dados); } catch (e) { if (e.name !== 'AbortError') toast('O envio foi recusado. Use Baixar pacote.'); }
  } else toast('Este navegador não compartilha arquivos. Use Baixar pacote.');
}
async function baixar() {
  const z = await zipar(arquivos()), a = document.createElement('a');
  a.href = URL.createObjectURL(z); a.download = `Vistoria_OS${curtoOS(S.os)}.zip`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast('Pacote salvo em Downloads.');
}

/* ---------- eventos ---------- */
let catNativa = 'fachada';
app.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.abrir) return ir('os', d.abrir);
  if (d.ir) return ir(d.ir);
  if (b.id === 'importar') return $('#txtin').click();
  if (b.id === 'manual') { const o = { id: uid(), criada: Date.now(), tipo: 'apartamento', status: 'nova', resp: respPadrao(), numero: '', endereco: '', cidade: '', uf: '', recado: '', condominio: '' }; await DB.put('os', o); return ir('editar', o.id); }
  if (b.id === 'instalar' && S.instalar) { S.instalar.prompt(); S.instalar = null; return pintar(); }
  if (b.id === 'excluir') {
    if (b.dataset.certeza) { for (const f of S.fotos) await DB.del('fotos', f.id); await DB.del('os', S.os.id); S.os = null; return ir('list'); }
    b.dataset.certeza = '1'; b.textContent = 'Toque de novo para excluir OS e fotos'; return;
  }
  if (d.sec != null) { S.sec = +d.sec; return pintarForm(); }
  if (b.id === 'antes') { S.sec--; return pintarForm(); }
  if (b.id === 'depois') { if (S.sec === FORM.length - 1) return ir('fotos'); S.sec++; return pintarForm(); }
  if (d.copiar) {
    const src = await DB.get('os', d.copiar);
    CAMPOS_PREDIO.forEach(k => { const v = src.resp[k]; S.os.resp[k] = Array.isArray(v) ? v.slice() : v; });
    if (!S.os.condominio && src.condominio) S.os.condominio = src.condominio;
    await salvarOS(); toast('Prédio e Condomínio copiados. Confira.'); return pintarForm(true);
  }
  if (d.k && S.view === 'form') {
    const r = S.os.resp, f = FORM.flatMap(s => s.fields).find(x => x.k === d.k);
    if (d.d) { const i = +d.i; r[f.k][i] = Math.max(0, (r[f.k][i] || 0) + (+d.d)); }
    else if (f.type === 'one') r[f.k] = r[f.k] === d.o ? '' : d.o;
    else r[f.k] = r[f.k].includes(d.o) ? r[f.k].filter(x => x !== d.o) : [...r[f.k], d.o];
    if (S.os.status === 'nova') S.os.status = 'andamento';
    await salvarOS(); return pintarForm(true);
  }
  if (d.modo) { S.modo = d.modo; localStorage.setItem('modoFoto', S.modo); return pintar(); }
  if (d.foto) {
    if (S.modo === 'app') return abrirCamera(d.foto);
    catNativa = d.foto; const inp = $('#natcam'); inp.setAttribute('capture', cat(d.foto).selfie ? 'user' : 'environment'); inp.value = ''; return inp.click();
  }
  if (d.ver) return verFoto(d.ver);
  if (b.id === 'compartilhar') return compartilhar();
  if (b.id === 'baixar') return baixar();
  if (b.id === 'concluir') { S.os.status = S.os.status === 'concluida' ? 'andamento' : 'concluida'; await salvarOS(); if (S.os.status === 'concluida') toast('Vistoria concluída. Envie o pacote ao escritório.'); return pintar(); }
});
app.addEventListener('input', async e => {
  const t = e.target;
  if (t.dataset.k && S.view === 'form') { S.os.resp[t.dataset.k] = t.value; await salvarOS(); }
  if (t.dataset.campo && S.view === 'editar') { S.os[t.dataset.campo] = t.value.trim(); await salvarOS(); }
});
$('#txtin').addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) importarArquivos(fs); });
$('#natcam').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  toast('Gravando a foto…'); const r = await novaFoto(f, catNativa, {}); if (r) toast(r.suspeita ? 'Foto gravada. Confira: ' + r.suspeita : 'Foto gravada'); pintar();
});
$('#camclose').addEventListener('click', fecharCamera);
$('#camflip').addEventListener('click', async () => { cam.frente = !cam.frente; try { await iniciarStream(); } catch (e) { toast('Não consegui trocar de câmera.'); } });
$('#shutter').addEventListener('click', disparar);
$('#camcats').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const antes = !!cat(cam.cat).selfie; cam.cat = b.dataset.cat; const agora = !!cat(cam.cat).selfie;
  if (antes !== agora) { cam.frente = agora; try { await iniciarStream(); } catch (err) { /* segue na câmera atual */ } }
  pintarCam();
});
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.instalar = e; if (S.view === 'list') pintar(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && !$('#cam').hidden) fecharCamera(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
window.__teste = { lerTxt, decodificar, zipar, resumo, nitidez, abrirImagem, S, DB };
ir('list');
