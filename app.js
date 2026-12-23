'use strict';
/* Vistoria em Campo — versão de teste de campo. Tudo fica gravado no aparelho (IndexedDB). */
const VERSAO = 'teste 0.3';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad2 = n => String(n).padStart(2, '0');
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dataCurta = d => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
const dataExtenso = d => `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
const vazio = v => v == null || v === '';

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
    contarFotos: id => tx('fotos', 'readonly', o => o.index('os').count(id)),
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
    descricao: g(/Descri\S+:\s*(.+)/), condominio: '', recado: '', apelido: '',
  };
  if (o.descricao === '...') o.descricao = '';
  return o;
}
function vencimento(o) {
  const m = (o.dataOS || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!m || !o.prazoDias) return null;
  const d = new Date(+m[3], +m[2] - 1, +m[1]);
  d.setDate(d.getDate() + (+o.prazoDias));
  return d;
}
function diasPrazo(o) {
  const v = vencimento(o); if (!v) return null;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  return Math.round((v - hoje) / 864e5);
}
function textoPrazo(o) {
  const v = vencimento(o), dias = diasPrazo(o); if (!v) return '';
  const dm = `${pad2(v.getDate())}/${pad2(v.getMonth() + 1)}`;
  return dias < 0 ? `Venceu ${dm}` : dias === 0 ? 'Vence hoje' : dias === 1 ? 'Vence amanhã' : `Vence ${dm}`;
}
function pillPrazo(o) {
  const dias = diasPrazo(o); if (dias == null) return '';
  return `<span class="pill ${dias <= 1 ? 'bad' : dias <= 2 ? 'warn' : 'pend'}">${textoPrazo(o)}</span>`;
}
/* identificação curta: "Apto 104" + logradouro + bairro, tirada do endereço da OS */
function partesEnd(o) {
  const e = (o.endereco || '').trim(), i = e.lastIndexOf(' - ');
  const antes = i > 0 ? e.slice(0, i) : e, bairro = i > 0 ? e.slice(i + 3).trim() : '';
  const m = antes.match(/^(.*),\s*(\S+)$/);
  const num = m && m[2] !== '0' ? m[2] : '', log = (m ? m[1] : antes).trim();
  return { log, num, bairro };
}
function tituloOS(o) {
  if (o.apelido) return o.apelido;
  const p = partesEnd(o);
  if (!p.log) return 'Endereço a completar';
  if (o.tipo === 'apartamento' && p.num) return `Apto ${p.num} · ${p.log}`;
  return p.num ? `${p.log}, ${p.num}` : p.log;
}
const telDigitos = o => (o.telefone || '').replace(/\D/g, '');
const linkMapa = o => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([o.endereco, o.cidade, o.uf, o.cep].filter(Boolean).join(', '));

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
    { k: 'andar', q: 'Andar', hint: '0 = térreo', type: 'ints', items: ['Andar'], req: true },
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
    { k: 'quadro', q: 'Disjuntores no quadro elétrico', type: 'one', o: ['0', '1', '2', '3', '4', 'Mais de 4'] },
    { k: 'padrao', q: 'Padrão de acabamento', type: 'one', o: PAD },
    { k: 'conserv', q: 'Estado de conservação', type: 'one', o: CONS }] },
  { t: 'Cômodos', fields: [
    { k: 'divisao', q: 'Divisão interna', type: 'nums', req: true, items: ['Quartos', 'Salas', 'Cozinha', 'Banheiros sociais', 'Banheiros privativos', 'Lavabos', 'Área de serviço', 'Varanda/sacada', 'Banheiro de serviço', 'Quarto de empregada', 'Hall/circulação', 'Armários completos'] },
    { k: 'garagem', q: 'Garagem', type: 'nums', items: ['Vagas cobertas', 'Vagas descobertas'] },
    { k: 'compl', q: 'Complementares', type: 'nums', items: ['Ar-condicionado', 'Escaninho'] },
    { k: 'outro', q: 'Outro cômodo', hint: 'se não estiver na lista', type: 'text', ph: 'Ex.: 1 área gourmet' }] },
  { t: 'Prédio', copy: true, fields: [
    { k: 'predio', q: 'Números do prédio', type: 'ints', items: ['Pavimentos', 'Aptos por andar', 'Elevadores'], d: [null, null, 0], req: true },
    { k: 'uso', q: 'Uso do prédio', type: 'one', o: ['Residencial', 'Comercial', 'Misto'], d: 'Residencial' },
    { k: 'idade', q: 'Idade estimada', type: 'one', o: ['Até 2 anos', '2 a 5', '5 a 10', '10 a 20', 'Mais de 20'] },
    { k: 'ppadrao', q: 'Padrão do prédio', hint: 'começa igual ao da unidade', type: 'one', o: PAD },
    { k: 'pconserv', q: 'Conservação do prédio', hint: 'começa igual à da unidade', type: 'one', o: CONS },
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
const CAMPOS = FORM.flatMap(s => s.fields);
const CAMPOS_PREDIO = FORM.filter(s => s.copy).flatMap(s => s.fields.map(f => f.k));
const ESPELHO = { padrao: 'ppadrao', conserv: 'pconserv' };
function respPadrao() {
  const r = {};
  CAMPOS.forEach(f => {
    if (f.type === 'nums') r[f.k] = f.items.map(() => 0);
    else if (f.type === 'ints') r[f.k] = (f.d || f.items.map(() => null)).slice();
    else if (f.type === 'many') r[f.k] = (f.d || []).slice();
    else r[f.k] = f.d || '';
  });
  return r;
}
function ajustarResp(o) {
  const base = respPadrao(), r = o.resp || {};
  CAMPOS.forEach(f => { if (!(f.k in r)) r[f.k] = base[f.k]; if ((f.type === 'ints' || f.type === 'nums') && !Array.isArray(r[f.k])) r[f.k] = base[f.k]; });
  o.resp = r;
}
const visivel = (f, r) => !f.showIf || f.showIf(r);
const obrig = (s, r) => s.fields.filter(f => (f.type === 'one' || f.req) && visivel(f, r));
const respondido = (f, r) => f.type === 'ints' ? (r[f.k] || []).every(v => !vazio(v)) : f.type === 'nums' ? (r[f.k] || []).some(v => v > 0) : !!r[f.k];
const feitas = (s, r) => obrig(s, r).filter(f => respondido(f, r));
function progresso(o) {
  const tot = FORM.reduce((n, s) => n + obrig(s, o.resp).length, 0), ok = FORM.reduce((n, s) => n + feitas(s, o.resp).length, 0);
  return { tot, ok, pct: tot ? Math.round(ok / tot * 100) : 0 };
}

/* ---------- GPS e movimento ---------- */
let gps = null, gpsWatch = null;
function ligarGps() {
  if (gpsWatch != null || !navigator.geolocation) return;
  gpsWatch = navigator.geolocation.watchPosition(p => {
    gps = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() };
    pintarGps();
  }, () => pintarGps(), { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}
const coordStr = g => `${Math.abs(g.lat).toFixed(8)}${g.lat < 0 ? 'S' : 'N'} ${Math.abs(g.lon).toFixed(8)}${g.lon < 0 ? 'W' : 'E'}`;
const textoGps = () => gps ? `GPS ±${Math.round(gps.acc)} m · ${coordStr(gps)}` : 'Aguardando o GPS. Fotos sem coordenadas ficam marcadas.';
function pintarGps() { document.querySelectorAll('.gpstxt, #camgps').forEach(e => e.textContent = textoGps()); }
function gms(v, pos, neg) {
  const a = Math.abs(v), g = Math.floor(a), mf = (a - g) * 60, m = Math.floor(mf), s = (mf - m) * 60;
  return `${v < 0 ? neg : pos} ${g}° ${pad2(m)}' ${s.toFixed(3).replace('.', ',')}"`;
}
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

/* ---------- fotos ---------- */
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
async function carimbarEGravar(blob, o, extra = {}) {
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
  const mv = extra.mov || null, motivos = [];
  if (mv && (mv.rot > LIM_ROT || mv.acc > LIM_ACC)) motivos.push('aparelho em movimento');
  if (nit < LIM_NITIDEZ) motivos.push('imagem sem nitidez');
  const f = {
    id: uid(), osId: o.id, selfie: !!extra.selfie, t: agora.getTime(), lat: pos && pos.lat, lon: pos && pos.lon, acc: pos && pos.acc,
    w: W, h: H, nitidez: nit, mov: mv, suspeita: motivos.join(' e '), semGps: !pos,
    blob: await paraBlob(c, 0.86), thumb: await paraBlob(tc, 0.7),
  };
  await DB.put('fotos', f);
  if (img.close) img.close();
  return f;
}
const ehSelfie = f => !!(f.selfie || f.cat === 'selfie');
function contasFotos(fotos) {
  const laudo = fotos.filter(f => !f.suspeita && !ehSelfie(f)).length;
  const susp = fotos.filter(f => f.suspeita).length, semGps = fotos.filter(f => f.semGps).length, selfie = fotos.some(ehSelfie);
  const falta = [];
  if (laudo < 6) falta.push(`${6 - laudo} para o mínimo de 6`);
  if (susp) falta.push(`${susp} para conferir`);
  return { total: fotos.length, ok: !falta.length, falta, semGps, selfie };
}

/* ---------- estado, navegação e retomada ---------- */
const S = { v: 'list', id: null, tab: 'dados', sec: 0, os: null, fotos: [], editando: false, modo: localStorage.getItem('modoFoto') || 'app', urls: [] };
const app = $('#app');
const TABS = ['dados', 'form', 'fotos', 'enviar'];
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); }
async function salvarOS() { S.os.alterada = Date.now(); await DB.put('os', S.os); lembrar(); }
const hashDe = st => st.v === 'os' ? `#os/${st.id}/${st.tab}/${st.sec}` : '#';
function lerHash() {
  const m = location.hash.match(/^#os\/([^/]+)\/(\w+)\/(\d+)/);
  return m && TABS.includes(m[2]) ? { v: 'os', id: m[1], tab: m[2], sec: Math.min(FORM.length - 1, +m[3]) } : { v: 'list' };
}
function lembrar() {
  try { if (S.v === 'os') localStorage.setItem('ultimo', JSON.stringify({ id: S.id, tab: S.tab, sec: S.sec, t: Date.now() })); } catch (e) { /* sem armazenamento */ }
}
function ultimo() { try { return JSON.parse(localStorage.getItem('ultimo') || 'null'); } catch (e) { return null; } }
/* modo: 'push' cria passo no histórico (lista → OS), 'replace' troca o atual (abas e blocos), 'none' só desenha */
async function ir(st, modo = 'replace') {
  if (st.v === 'os') {
    if (!S.os || S.os.id !== st.id) { const o = await DB.get('os', st.id); if (!o) return ir({ v: 'list' }, 'replace'); ajustarResp(o); S.os = o; S.editando = false; }
    S.fotos = (await DB.fotosDe(st.id)).sort((a, b) => a.t - b.t);
    Object.assign(S, { v: 'os', id: st.id, tab: st.tab || 'dados', sec: st.sec || 0 });
    ligarGps();
  } else { S.v = 'list'; S.id = null; S.os = null; S.fotos = []; }
  const hst = { v: S.v, id: S.id, tab: S.tab, sec: S.sec, dentro: modo === 'push' || !!(history.state && history.state.dentro && S.v === 'os') };
  if (modo === 'push') history.pushState(hst, '', hashDe(hst)); else if (modo === 'replace') history.replaceState(hst, '', hashDe(hst));
  lembrar();
  await pintar();
  window.scrollTo(0, 0);
}
function voltarLista() { if (history.state && history.state.dentro) history.back(); else ir({ v: 'list' }, 'replace'); }
window.addEventListener('popstate', async () => {
  if (!$('#cam').hidden) { await fecharCamInterno(); return; }
  if (!$('#viewer').hidden) { $('#viewer').hidden = true; $('#viewer').innerHTML = ''; }
  await ir(lerHash(), 'none');
});
function limparUrls() { S.urls.forEach(u => URL.revokeObjectURL(u)); S.urls = []; }
const url = b => { const u = URL.createObjectURL(b); S.urls.push(u); return u; };
const curtoOS = o => { const m = (o.numero || '').match(/(\d{6,})\s*\//); return m ? m[1].replace(/^0+/, '') : (o.numero || 'sem número'); };
const rotTipo = t => ({ apartamento: 'Apartamento', casa: 'Casa', lote: 'Lote' }[t] || t);
const NOME_TAB = { dados: 'Dados', form: 'Formulário', fotos: 'Fotos', enviar: 'Enviar' };

async function pintar() {
  limparUrls();
  if (S.v === 'list') return pintarLista();
  if (S.tab === 'form') return pintarForm();
  if (S.tab === 'fotos') return pintarFotos();
  if (S.tab === 'enviar') return pintarEnviar();
  return pintarDados();
}

/* ---------- painel inicial ---------- */
async function pintarLista() {
  const todas = (await DB.all('os')).sort((a, b) => (vencimento(a) || 9e15) - (vencimento(b) || 9e15));
  for (const o of todas) { ajustarResp(o); o._fotos = await DB.contarFotos(o.id); }
  const abertas = todas.filter(o => o.status !== 'concluida'), aEnviar = todas.filter(o => o.status === 'concluida' && !o.enviada), enviadas = todas.filter(o => o.status === 'concluida' && o.enviada);
  const urgentes = abertas.filter(o => { const d = diasPrazo(o); return d != null && d <= 1; }).length;
  const u = ultimo(), cont = u && todas.find(o => o.id === u.id && o.status === 'andamento');
  const cartao = o => {
    const p = partesEnd(o), pr = progresso(o), tel = telDigitos(o);
    return `<div class="card"><button class="cmain" data-abrir="${o.id}">
      <div class="top"><span class="os">OS …${esc(curtoOS(o))} · ${esc(rotTipo(o.tipo))}</span><span>${o.status === 'concluida' ? `<span class="pill ${o.enviada ? 'ok' : 'warn'}">${o.enviada ? 'Enviada' : 'Falta enviar'}</span>` : pillPrazo(o)}</span></div>
      <h3>${esc(tituloOS(o))}</h3>
      <div class="addr">${esc([p.bairro, o.cidade].filter(Boolean).join(' · '))}</div>
      ${o.contato ? `<div class="who">Contato: <b>${esc(o.contato)}</b></div>` : ''}
      <div class="prog">${o.status === 'nova' ? 'Não iniciada' : `Formulário ${pr.pct}% · ${o._fotos} foto${o._fotos === 1 ? '' : 's'}`}</div>
    </button><div class="cacts">${tel ? `<a href="tel:${tel}">Ligar</a><a href="https://wa.me/55${tel}" target="_blank" rel="noopener">WhatsApp</a>` : ''}<a href="${linkMapa(o)}" target="_blank" rel="noopener">Mapa</a></div></div>`;
  };
  app.innerHTML = `<div class="appbar"><div class="tit"><h2>Minhas vistorias</h2><div class="sub">${VERSAO} · dados gravados neste aparelho</div></div></div><div class="screen">
    ${todas.length ? `<div class="tiles"><div class="tile"><div class="n">${abertas.length}</div><div class="l">A fazer</div></div><div class="tile ${urgentes ? 'alert' : ''}"><div class="n">${urgentes}</div><div class="l">Vencem até amanhã</div></div><div class="tile ${aEnviar.length ? 'alert' : ''}"><div class="n">${aEnviar.length}</div><div class="l">Falta enviar</div></div></div>` : ''}
    ${cont ? `<button class="cont" data-continuar="1"><b>Continuar: ${esc(tituloOS(cont))}</b><small>Parou em ${NOME_TAB[u.tab] || 'Dados'}${u.tab === 'form' ? ' · ' + FORM[u.sec].t : ''}</small></button>` : ''}
    ${todas.length ? '' : '<div class="empty"><b>Nenhuma OS no aparelho</b>Salve o anexo TXT da convocação e toque em Importar OS. Dá para escolher vários de uma vez.</div>'}
    ${abertas.length ? '<div class="sectlabel">A fazer</div>' + abertas.map(cartao).join('') : ''}
    ${aEnviar.length ? '<div class="sectlabel">Concluídas, falta enviar</div>' + aEnviar.map(cartao).join('') : ''}
    ${enviadas.length ? '<div class="sectlabel">Enviadas</div>' + enviadas.map(cartao).join('') : ''}
    <div class="rowbtns"><button class="add" id="importar">Importar OS (arquivo TXT)</button><button class="sbtn" id="manual">Nova OS em branco</button>${S.instalar ? '<button class="sbtn" id="instalar">Instalar na tela inicial</button>' : ''}</div>
  </div>`;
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

/* ---------- área de trabalho da OS: cabeçalho fixo + abas embaixo ---------- */
const SVG_CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>';
function cabecalho() {
  const o = S.os, p = partesEnd(o), tel = telDigitos(o);
  const sub = [o.contato || 'sem contato', p.bairro, textoPrazo(o)].filter(Boolean).join(' · ');
  return `<div class="appbar"><button class="back" id="voltar" aria-label="Voltar para a lista">‹</button><div class="tit"><h2>${esc(tituloOS(o))}</h2><div class="sub">${esc(sub)}</div></div>${tel ? `<a class="call" href="tel:${tel}" aria-label="Ligar para ${esc(o.contato || 'o contato')}">Ligar</a>` : ''}</div>`;
}
function abas() {
  const p = progresso(S.os), n = S.fotos.length;
  const t = (id, rot, sm) => `<button class="t" data-tab="${id}" aria-current="${S.tab === id}">${rot}<small>${sm}</small></button>`;
  return `<nav class="tabs"><div>${t('dados', 'Dados', 'da OS')}${t('form', 'Formulário', `<span id="tabprog">${p.ok}/${p.tot}</span>`)}<button class="fab" id="fab" aria-label="Tirar foto">${SVG_CAM}</button>${t('fotos', 'Fotos', n)}${t('enviar', 'Enviar', S.os.status === 'concluida' ? (S.os.enviada ? 'enviada' : 'concluída') : 'revisar')}</div></nav>`;
}
function pintarDados() {
  const o = S.os, tel = telDigitos(o);
  let corpo;
  if (S.editando) {
    const c = (k, rot, tipo = 'text') => `<label class="f" for="e-${k}">${rot}</label><input type="${tipo}" id="e-${k}" data-campo="${k}" value="${esc(o[k] || '')}">`;
    corpo = `<label class="f" for="e-tipo">Tipo de imóvel</label>
      <select id="e-tipo" data-campo="tipo"><option value="apartamento">Apartamento</option><option value="casa" disabled>Casa (em breve)</option><option value="lote" disabled>Lote (em breve)</option></select>
      ${c('apelido', 'Nome curto no cabeçalho (opcional, ex.: Apto 104 Bl B)')}${c('endereco', 'Endereço')}${c('condominio', 'Nome do condomínio')}${c('cidade', 'Cidade (vai no carimbo da foto)')}${c('uf', 'UF')}${c('cep', 'CEP')}
      ${c('contato', 'Nome do contato')}${c('telefone', 'Telefone do contato', 'tel')}${c('cliente', 'Cliente')}${c('matricula', 'Matrícula')}${c('numero', 'Número da OS')}${c('dataOS', 'Data da OS (dd/mm/aaaa)')}${c('prazoDias', 'Prazo em dias')}
      <label class="f" for="e-recado">Recado do escritório</label><textarea id="e-recado" data-campo="recado">${esc(o.recado || '')}</textarea>
      <div class="rowbtns"><button class="add" id="fimedicao">Pronto</button></div>`;
  } else {
    const kv = (k, v) => v ? `<div class="kv"><div class="k">${k}</div><div class="v">${v}</div></div>` : '';
    corpo = `${o.recado ? `<div class="box" style="margin:0 0 12px"><b>Recado do escritório</b><br>${esc(o.recado)}</div>` : ''}
      <div class="hero">
        ${kv('Contato', `${esc(o.contato || '—')}${tel ? `<br><a href="tel:${tel}">${esc(o.telefone)}</a> · <a href="https://wa.me/55${tel}" target="_blank" rel="noopener">WhatsApp</a>` : ''}`)}
        ${kv('Endereço', `${esc(o.endereco || '—')}<br>${esc([o.cidade, o.uf].filter(Boolean).join(' - '))}${o.cep ? ' · ' + esc(o.cep) : ''}<br><a href="${linkMapa(o)}" target="_blank" rel="noopener">Abrir no mapa</a>`)}
        ${kv('Condomínio', esc(o.condominio))}${kv('Cliente', esc(o.cliente))}${kv('Matrícula', esc(o.matricula))}
        ${kv('OS', `${esc(o.numero || '—')}${o.atividade ? ' · ' + esc(o.atividade) : ''}${o.dataOS ? '<br>Emitida em ' + esc(o.dataOS) : ''}${textoPrazo(o) ? ' · ' + textoPrazo(o) : ''}`)}
        ${kv('Corresp.', esc(o.correspondente))}${kv('Agência', esc(o.agencia))}
      </div>
      <div class="rowbtns"><button class="add" data-tab="form">${o.status === 'nova' ? 'Começar a vistoria' : 'Continuar o formulário'}</button><button class="sbtn" id="editar">Corrigir dados</button><button class="sbtn danger" id="excluir">Excluir OS</button></div>`;
  }
  app.innerHTML = cabecalho() + `<div class="screen">${corpo}</div>` + abas();
  if (S.editando) $('#e-tipo').value = o.tipo;
}

/* ---------- formulário ---------- */
function htmlCampo(f, r) {
  if (!visivel(f, r)) return '';
  const h = f.hint ? `<small>${esc(f.hint)}</small>` : '';
  if (f.type === 'one' || f.type === 'many') {
    const on = o => f.type === 'one' ? r[f.k] === o : (r[f.k] || []).includes(o);
    return `<div class="qblock"><div class="q">${esc(f.q)}${h}</div><div class="opts">${f.o.map(o => `<button class="opt" data-k="${f.k}" data-o="${esc(o)}" aria-pressed="${on(o)}">${esc(o)}</button>`).join('')}</div></div>`;
  }
  if (f.type === 'ints') {
    const v = r[f.k] || [];
    return `<div class="qblock">${f.items.length > 1 ? `<div class="q">${esc(f.q)}</div>` : ''}<div class="intgrid">${f.items.map((nm, i) => `<label class="int"><span>${esc(nm)}${f.items.length === 1 && f.hint ? ' · ' + esc(f.hint) : ''}</span><input type="number" inputmode="numeric" min="0" max="300" data-k="${f.k}" data-i="${i}" value="${vazio(v[i]) ? '' : v[i]}" placeholder="—"></label>`).join('')}</div>${f.k === 'predio' ? '<div class="derived" id="unidades"></div>' : ''}</div>`;
  }
  if (f.type === 'nums') {
    const v = r[f.k] || [];
    return `<div class="qblock"><div class="q">${esc(f.q)}</div><div class="numgrid">${f.items.map((nm, i) => `<div class="num ${v[i] > 0 ? 'on' : ''}"><span class="nm">${esc(nm)}</span><button data-k="${f.k}" data-i="${i}" data-d="-1" aria-label="Menos ${esc(nm)}">−</button><span class="val">${v[i] || 0}</span><button data-k="${f.k}" data-i="${i}" data-d="1" aria-label="Mais ${esc(nm)}">+</button></div>`).join('')}</div></div>`;
  }
  if (f.type === 'text') return `<div class="qblock"><div class="q"><label for="i-${f.k}">${esc(f.q)}</label>${h}</div><input type="text" id="i-${f.k}" data-k="${f.k}" placeholder="${esc(f.ph || '')}" value="${esc(r[f.k] || '')}"></div>`;
  return `<div class="qblock"><div class="q"><label for="i-${f.k}">${esc(f.q)}</label></div><textarea id="i-${f.k}" data-k="${f.k}" placeholder="${esc(f.ph || '')}">${esc(r[f.k] || '')}</textarea></div>`;
}
async function fontesCopia() {
  const todas = await DB.all('os');
  return todas.filter(x => x.id !== S.os.id && x.resp && Array.isArray(x.resp.predio) && !vazio(x.resp.predio[0]) && x.resp.predio[0] > 0).sort((a, b) => (b.alterada || 0) - (a.alterada || 0)).slice(0, 3);
}
function pintarProgresso() {
  const o = S.os, r = o.resp, p = progresso(o);
  const fill = $('.fill'); if (fill) fill.style.width = p.pct + '%';
  const lab = $('.plab'); if (lab) lab.innerHTML = `<span>${p.ok} de ${p.tot} respostas</span><span>${p.pct}%</span>`;
  const tp = $('#tabprog'); if (tp) tp.textContent = `${p.ok}/${p.tot}`;
  document.querySelectorAll('.secnav button').forEach((b, i) => b.classList.toggle('full', obrig(FORM[i], r).length > 0 && feitas(FORM[i], r).length === obrig(FORM[i], r).length));
  const un = $('#unidades'); if (un) { const v = r.predio || []; un.innerHTML = `Unidades no prédio: <b>${v[0] && v[1] ? v[0] * v[1] : '—'}</b>`; }
}
async function pintarForm(manter) {
  const o = S.os, r = o.resp, s = FORM[S.sec], y = window.scrollY;
  const fontes = s.copy ? await fontesCopia() : [];
  const falta = FORM.findIndex((x, i) => i > S.sec && feitas(x, r).length < obrig(x, r).length);
  const prox = S.sec < FORM.length - 1 ? `<button class="nextsec" id="depois">Próximo bloco: ${FORM[S.sec + 1].t} ›</button>` : `<button class="nextsec" data-tab="enviar">Revisar e enviar ›</button>`;
  app.innerHTML = cabecalho() +
    `<div class="secnav">${FORM.map((x, i) => `<button data-sec="${i}" aria-current="${i === S.sec}">${x.t}</button>`).join('')}</div>
    <div class="screen"><div class="track"><div class="fill"></div></div><div class="plab"></div>
    ${fontes.map(x => `<button class="copyprev" data-copiar="${x.id}">Copiar Prédio e Condomínio de: ${esc(tituloOS(x))}</button>`).join('')}
    ${s.fields.map(f => htmlCampo(f, r)).join('')}${prox}</div>` + abas();
  pintarProgresso();
  window.scrollTo(0, manter ? y : 0);
  const cur = app.querySelector('.secnav [aria-current="true"]'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
  void falta;
}

/* ---------- fotos ---------- */
function pintarFotos() {
  const o = S.os, cf = contasFotos(S.fotos);
  const grade = S.fotos.map((f, i) => `<button class="th ${f.suspeita ? 'flag' : ''}" data-ver="${f.id}" aria-label="Ver foto ${i + 1}"><img src="${url(f.thumb)}" alt=""><span class="num">${i + 1}</span>${f.suspeita ? '<span class="tag">conferir</span>' : ehSelfie(f) ? '<span class="tag self">selfie</span>' : ''}</button>`).join('');
  app.innerHTML = cabecalho() + `<div class="screen">
    <div class="meta" style="margin:0 0 10px"><span class="pill ${cf.ok ? 'ok' : 'warn'}">${cf.total} foto${cf.total === 1 ? '' : 's'}${cf.ok ? ' · mínimo atendido' : ' · falta ' + cf.falta.join(', ')}</span><span class="pill ${cf.selfie ? 'ok' : 'pend'}">${cf.selfie ? 'Selfie feita' : 'Sem selfie'}</span></div>
    ${S.fotos.length ? `<div class="grid">${grade}</div>` : '<div class="empty"><b>Nenhuma foto ainda</b>Toque no botão da câmera, embaixo, e vá disparando. Não precisa dizer o que é cada foto.</div>'}
    <p class="hint gpstxt"></p>
    <p class="hint">Carimbo: ${esc(dataExtenso(new Date()))} · coordenadas · ${esc([o.cidade, o.uf].filter(Boolean).join(' - ') || 'cidade não informada (corrija em Dados)')}. Para a selfie, toque em "Selfie" dentro da câmera.</p>
    <button class="linkbtn" id="trocamodo">Câmera em uso: ${S.modo === 'app' ? 'do app (rápida)' : 'do aparelho'} · trocar</button>
  </div>` + abas();
  pintarGps();
}
function verFoto(id) {
  const f = S.fotos.find(x => x.id === id); if (!f) return;
  const v = $('#viewer'), u = URL.createObjectURL(f.blob);
  v.innerHTML = `<img src="${u}" alt="Foto ampliada">${f.suspeita ? `<div class="vnote">Marcada para conferir: ${esc(f.suspeita)}.</div>` : ''}${f.semGps ? '<div class="vnote">Foto sem coordenadas.</div>' : ''}
    <div class="vbar">${f.suspeita ? '<button data-v="boa">Está boa</button>' : ''}<button data-v="selfie">${ehSelfie(f) ? 'Não é a selfie' : 'É a selfie'}</button><button data-v="excluir">Excluir</button><button data-v="fechar">Fechar</button></div>`;
  v.hidden = false;
  v.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.v === 'excluir' && !b.dataset.certeza) { b.dataset.certeza = '1'; b.textContent = 'Confirmar exclusão'; return; }
    if (b.dataset.v === 'boa') { f.suspeita = ''; await DB.put('fotos', f); }
    if (b.dataset.v === 'selfie') { f.selfie = !ehSelfie(f); delete f.cat; await DB.put('fotos', f); }
    if (b.dataset.v === 'excluir') { await DB.del('fotos', f.id); S.fotos = S.fotos.filter(x => x.id !== f.id); }
    URL.revokeObjectURL(u); v.hidden = true; v.innerHTML = ''; pintar();
  };
}
async function novaFoto(blob, extra) {
  try {
    const f = await carimbarEGravar(blob, S.os, extra);
    S.fotos.push(f);
    if (S.os.status === 'nova') { S.os.status = 'andamento'; await salvarOS(); }
    return f;
  } catch (e) { console.error(e); toast('Não consegui gravar a foto. Tente de novo.'); return null; }
}
function tirarFoto() {
  if (S.modo === 'app') return abrirCamera();
  const inp = $('#natcam'); inp.value = ''; inp.click();
}

/* câmera dentro do app */
const cam = { stream: null, ic: null, frente: false, fila: Promise.resolve(), ultima: null };
async function abrirCamera() {
  cam.frente = false; cam.ultima = null;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('Este navegador não abre a câmera no app. Troque para a câmera do aparelho na aba Fotos.'); return; }
  try { await iniciarStream(); } catch (e) { console.error(e); toast('Sem acesso à câmera. Autorize, ou troque para a câmera do aparelho na aba Fotos.'); return; }
  history.pushState({ ...(history.state || {}), cam: true }, '', location.hash);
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
  $('#caminfo').textContent = tituloOS(S.os);
  $('#camflip').textContent = cam.frente ? 'Voltar à traseira' : 'Selfie';
  $('#camcount').textContent = `${S.fotos.length} foto${S.fotos.length === 1 ? '' : 's'}`;
  const l = $('#camlast');
  if (cam.ultima) { l.className = cam.ultima.suspeita ? 'flag' : ''; l.innerHTML = `<img src="${url(cam.ultima.thumb)}" alt="">${cam.ultima.suspeita ? '<br>conferir' : ''}`; } else { l.className = ''; l.innerHTML = ''; }
  pintarGps();
}
async function disparar() {
  if (!cam.stream) return;
  const t0 = Date.now(), selfie = cam.frente, fl = $('#flash');
  fl.classList.add('on'); setTimeout(() => fl.classList.remove('on'), 60);
  let blob = null;
  if (cam.ic) { try { blob = await cam.ic.takePhoto(); } catch (e) { blob = null; } }
  if (!blob) {
    const v = $('#video'), c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    if (!c.width) { toast('A câmera ainda não está pronta.'); return; }
    c.getContext('2d').drawImage(v, 0, 0); blob = await paraBlob(c, 0.92);
  }
  const mv = movimentoDesde(t0);
  cam.fila = cam.fila.then(async () => { const f = await novaFoto(blob, { mov: mv, selfie }); if (f) { cam.ultima = f; if (!$('#cam').hidden) pintarCam(); } });
}
async function fecharCamInterno() { pararStream(); $('#cam').hidden = true; await cam.fila; await pintar(); }
function fecharCamera() { if (history.state && history.state.cam) history.back(); else fecharCamInterno(); }

/* ---------- revisão e envio ---------- */
function pendencias() {
  const o = S.os, r = o.resp, pend = FORM.map((s, i) => [s.t, obrig(s, r).length - feitas(s, r).length, i]).filter(x => x[1] > 0), cf = contasFotos(S.fotos);
  const comodos = (r.divisao || []).slice(0, 2).reduce((a, b) => a + b, 0);
  return { pend, cf, semComodos: !comodos, semDescr: r.grave === 'Sim' && !String(r.descr || '').trim() };
}
function pintarEnviar() {
  const o = S.os, { pend, cf, semComodos, semDescr } = pendencias();
  const row = (ok, t, d, acao) => `<div class="chk ${ok ? 'ok' : 'no'}"><span class="ic">${ok ? '✓' : '!'}</span><div style="flex:1">${t}<small>${esc(d)}</small></div>${!ok && acao ? acao : ''}</div>`;
  const irPara = (rot, attrs) => `<button class="sbtn" ${attrs}>${rot}</button>`;
  const tudo = !pend.length && cf.ok && !semComodos && !semDescr;
  app.innerHTML = cabecalho() + `<div class="screen">
    ${row(!pend.length, 'Formulário', pend.length ? 'Falta: ' + pend.map(x => `${x[0]} (${x[1]})`).join(', ') : 'Todas as respostas preenchidas', pend.length ? irPara('Completar', `data-irsec="${pend[0][2]}"`) : '')}
    ${row(cf.ok, 'Fotos', cf.ok ? `${cf.total} fotos, mínimo atendido` : 'Falta: ' + cf.falta.join(', '), irPara('Ver fotos', 'data-tab="fotos"'))}
    ${row(cf.selfie, 'Selfie em frente ao imóvel', cf.selfie ? 'Feita. Vai separada, fora do relatório fotográfico' : 'Recomendada pela Caixa. Use o botão Selfie na câmera')}
    ${row(!cf.semGps, 'Coordenadas', cf.semGps ? `${cf.semGps} foto${cf.semGps > 1 ? 's' : ''} sem coordenadas` : 'Todas as fotos têm coordenadas')}
    ${row(!semDescr, 'Problemas', semDescr ? 'Marcou problema grave e não descreveu' : (o.resp.grave === 'Sim' ? 'Problema descrito' : 'Nenhum problema grave marcado'), irPara('Descrever', 'data-irsec="5"'))}
    <p class="hint">Em condomínio, o banco pede pelo menos 2 fotos das áreas comuns.</p>
    <div class="box"><b>${o.status === 'concluida' ? 'Enviar ao escritório' : 'Concluir e enviar ao escritório'}</b><br>Vão as fotos carimbadas e um resumo com as respostas e as coordenadas em graus, minutos e segundos.
      <div class="rowbtns"><button class="add" id="compartilhar">${tudo ? '' : 'Concluir assim e '}Enviar por WhatsApp ou e-mail</button><button class="sbtn" id="baixar">Baixar pacote (.zip)</button></div>
      <span class="hint">Sem sinal? Toque em "Só concluir" e envie depois: nada se perde.${o.enviada ? ' Enviada em ' + dataCurta(new Date(o.enviada)) + '.' : ''}</span>
      <div class="rowbtns"><button class="sbtn" id="concluir">${o.status === 'concluida' ? 'Reabrir vistoria' : 'Só concluir'}</button></div></div>
  </div>` + abas();
}
function resumo() {
  const o = S.os, r = o.resp, L = [];
  const ref = S.fotos.find(f => !f.semGps && !ehSelfie(f)) || S.fotos.find(f => !f.semGps);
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
      if (f.type === 'ints') {
        f.items.forEach((nm, i) => L.push(`${nm}: ${vazio(v[i]) ? '(não informado)' : v[i]}`));
        if (f.k === 'predio' && v[0] && v[1]) L.push(`Unidades no prédio: ${v[0] * v[1]}`);
      } else if (f.type === 'nums') {
        if (!v.some(Boolean)) L.push(`${f.q}: nada informado`);
        f.items.forEach((nm, i) => { if (v[i]) L.push(`${nm}: ${v[i]}`); });
      } else if (f.type === 'many') L.push(`${f.q}: ${(v || []).join(', ') || 'nenhum'}`);
      else if (v) L.push(`${f.q}: ${v}`);
      else if (f.type === 'one') L.push(`${f.q}: (não respondido)`);
    });
  });
  L.push('', '== FOTOS ==', `Total: ${S.fotos.length}`, `Selfie: ${S.fotos.some(ehSelfie) ? 'sim (arquivo com _selfie no nome)' : 'não'}`, '', `Gerado pelo app Vistoria em Campo (${VERSAO}) em ${dataCurta(new Date())}`);
  return L.join('\r\n');
}
function arquivos() {
  const o = S.os, base = `OS${curtoOS(o)}`;
  const fs = S.fotos.map((f, i) => new File([f.blob], `${base}_${pad2(i + 1)}${ehSelfie(f) ? '_selfie' : ''}.jpg`, { type: 'image/jpeg', lastModified: f.t }));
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
async function marcarEnviada() { S.os.status = 'concluida'; S.os.enviada = Date.now(); await salvarOS(); pintar(); }
async function compartilhar() {
  const fs = arquivos(), o = S.os, dados = { files: fs, title: `Vistoria OS ${o.numero}`, text: `Vistoria OS ${o.numero} - ${tituloOS(o)}` };
  if (navigator.canShare && navigator.canShare({ files: fs })) {
    try { await navigator.share(dados); await marcarEnviada(); toast('Marcada como enviada.'); } catch (e) { if (e.name !== 'AbortError') toast('O envio foi recusado. Use Baixar pacote.'); }
  } else toast('Este navegador não compartilha arquivos. Use Baixar pacote.');
}
async function baixar() {
  const z = await zipar(arquivos()), a = document.createElement('a');
  a.href = URL.createObjectURL(z); a.download = `Vistoria_OS${curtoOS(S.os)}.zip`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast('Pacote salvo em Downloads.');
}

/* ---------- eventos ---------- */
const naOS = extra => ({ v: 'os', id: S.id, tab: S.tab, sec: S.sec, ...extra });
app.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.abrir) { const o = await DB.get('os', d.abrir); return ir({ v: 'os', id: d.abrir, tab: o && o.status !== 'nova' ? 'form' : 'dados', sec: 0 }, 'push'); }
  if (d.continuar) { const u = ultimo(); return ir({ v: 'os', id: u.id, tab: u.tab, sec: u.sec }, 'push'); }
  if (b.id === 'voltar') return voltarLista();
  if (b.id === 'importar') return $('#txtin').click();
  if (b.id === 'manual') { const o = { id: uid(), criada: Date.now(), tipo: 'apartamento', status: 'nova', resp: respPadrao(), numero: '', endereco: '', cidade: '', uf: '', recado: '', condominio: '', apelido: '' }; await DB.put('os', o); S.os = null; await ir({ v: 'os', id: o.id, tab: 'dados', sec: 0 }, 'push'); S.editando = true; return pintar(); }
  if (b.id === 'instalar' && S.instalar) { S.instalar.prompt(); S.instalar = null; return pintar(); }
  if (b.id === 'fab') return tirarFoto();
  if (d.tab) return ir(naOS({ tab: d.tab }));
  if (d.irsec != null) return ir(naOS({ tab: 'form', sec: +d.irsec }));
  if (b.id === 'editar') { S.editando = true; return pintar(); }
  if (b.id === 'fimedicao') { S.editando = false; return pintar(); }
  if (b.id === 'excluir') {
    if (d.certeza) { for (const f of S.fotos) await DB.del('fotos', f.id); await DB.del('os', S.os.id); localStorage.removeItem('ultimo'); return voltarLista(); }
    d.certeza = '1'; b.textContent = 'Toque de novo para excluir OS e fotos'; return;
  }
  if (d.sec != null) return ir(naOS({ sec: +d.sec }));
  if (b.id === 'depois') return ir(naOS({ sec: S.sec + 1 }));
  if (d.copiar) {
    const src = await DB.get('os', d.copiar);
    CAMPOS_PREDIO.forEach(k => { const v = src.resp[k]; if (v !== undefined) S.os.resp[k] = Array.isArray(v) ? v.slice() : v; });
    if (!S.os.condominio && src.condominio) S.os.condominio = src.condominio;
    await salvarOS(); toast('Prédio e Condomínio copiados. Confira.'); return pintarForm(true);
  }
  if (d.k && S.tab === 'form') {
    const r = S.os.resp, f = CAMPOS.find(x => x.k === d.k);
    if (d.d) { const i = +d.i; r[f.k][i] = Math.max(0, (r[f.k][i] || 0) + (+d.d)); }
    else if (f.type === 'one') { r[f.k] = r[f.k] === d.o ? '' : d.o; const esp = ESPELHO[f.k]; if (esp && r[f.k] && !r[esp]) r[esp] = r[f.k]; }
    else r[f.k] = r[f.k].includes(d.o) ? r[f.k].filter(x => x !== d.o) : [...r[f.k], d.o];
    if (S.os.status === 'nova') S.os.status = 'andamento';
    await salvarOS(); return pintarForm(true);
  }
  if (b.id === 'trocamodo') { S.modo = S.modo === 'app' ? 'aparelho' : 'app'; localStorage.setItem('modoFoto', S.modo); return pintar(); }
  if (d.ver) return verFoto(d.ver);
  if (b.id === 'compartilhar') return compartilhar();
  if (b.id === 'baixar') return baixar();
  if (b.id === 'concluir') {
    if (S.os.status === 'concluida') { S.os.status = 'andamento'; S.os.enviada = null; } else { S.os.status = 'concluida'; toast('Concluída. Falta enviar ao escritório.'); }
    await salvarOS(); return pintar();
  }
});
app.addEventListener('input', async e => {
  const t = e.target, d = t.dataset;
  if (d.k && S.tab === 'form') {
    const r = S.os.resp;
    if (d.i != null) r[d.k][+d.i] = t.value === '' ? null : Math.max(0, parseInt(t.value, 10) || 0); else r[d.k] = t.value;
    if (S.os.status === 'nova') S.os.status = 'andamento';
    await salvarOS(); pintarProgresso();
  }
  if (d.campo && S.editando) { S.os[d.campo] = t.value.trim(); await salvarOS(); }
});
$('#txtin').addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) importarArquivos(fs); });
$('#natcam').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  toast('Gravando a foto…'); const r = await novaFoto(f, {}); if (r) toast(r.suspeita ? 'Foto gravada. Confira: ' + r.suspeita : `Foto ${S.fotos.length} gravada`); pintar();
});
$('#camclose').addEventListener('click', fecharCamera);
$('#camflip').addEventListener('click', async () => { cam.frente = !cam.frente; try { await iniciarStream(); } catch (e) { cam.frente = !cam.frente; toast('Não consegui trocar de câmera.'); } pintarCam(); });
$('#shutter').addEventListener('click', disparar);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.instalar = e; if (S.v === 'list') pintar(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { lembrar(); if (!$('#cam').hidden) fecharCamera(); } });

if ('serviceWorker' in navigator) {
  const tinha = !!navigator.serviceWorker.controller; let recarregou = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!tinha || recarregou || !$('#cam').hidden) return; recarregou = true; location.reload(); });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
window.__teste = { lerTxt, decodificar, zipar, resumo, nitidez, abrirImagem, tituloOS, S, DB };

/* partida: volta para onde parou se a interrupção foi recente */
(async () => {
  const h = lerHash();
  if (h.v === 'os') { history.replaceState({ v: 'list' }, '', '#'); return ir(h, 'push'); }
  const u = ultimo(), o = u && Date.now() - u.t < 3 * 3600e3 ? await DB.get('os', u.id) : null;
  await ir({ v: 'list' }, 'replace');
  if (o && o.status === 'andamento') { await ir({ v: 'os', id: u.id, tab: u.tab, sec: u.sec }, 'push'); toast('Voltei para onde você parou.'); }
})();
