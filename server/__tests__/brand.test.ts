import express from 'express';
import fs from 'fs';
import type { AddressInfo } from 'net';
import { assert, assertEqual, assertRejects, runCases, type TestCase, type TestCaseResult } from '../../scripts/testHarness.ts';
import type { AnonymizedFinancialContext } from '../../src/modules/ai-cfo/aiContextBuilder.ts';
import { cfoSystemInstruction } from '../aiProvider.ts';
import { composeCfoCriticalMessage, composeDueTodayMessage, composeOverdueMessage, composeWeeklySummary } from '../integrations/alerts/notificationService.ts';
import { calendarEventContent } from '../integrations/alerts/calendarSync.ts';
import type { AgendaItem } from '../integrations/alerts/agendaBuilder.ts';
import { BACKUP_FILE_PREFIX, backupFolderName } from '../integrations/backupService.ts';
import { composeBackupFailedMessage } from '../integrations/dbBackup/dbBackupAlerts.ts';
import { privacyNotice } from '../mcpHandler.ts';
import { brandNameForAi } from '../brand/aiSafeName.ts';
import { brandIndexHtml, brandManifest } from '../brand/brandPages.ts';
import { createBrandRouter } from '../brand/brandRoutes.ts';
import { createBrandStore, type BrandBackend, type BrandRow } from '../brand/brandStore.ts';
import { detectImageType, validateBrandImage } from '../brand/imageValidation.ts';

const bytes = (head: number[], size = 64) => {
  const b = Buffer.alloc(size);
  Buffer.from(head).copy(b);
  return b;
};
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]);
const ICO = bytes([0x00, 0x00, 0x01, 0x00, 0x01, 0x00]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = Buffer.from('<!doctype html><html><body>renomeado para .png</body></html>');

function memoryBackend(options: { terms?: string[]; broken?: boolean } = {}) {
  let row: BrandRow | null = null;
  const files = new Map<string, Buffer>();
  let reads = 0;
  const fail = () => {
    if (options.broken) throw new Error('relation "app_branding" does not exist');
  };
  const backend: BrandBackend = {
    readRow: async () => { reads += 1; fail(); return row; },
    writeRow: async (next) => { fail(); row = next; },
    deleteRow: async () => { fail(); row = null; },
    upload: async (path, content) => { files.set(path, content); },
    download: async (path) => files.get(path) ?? null,
    remove: async (paths) => { paths.forEach((p) => files.delete(p)); },
    sensitiveTerms: async () => options.terms ?? [],
  };
  return { backend, files, reads: () => reads, row: () => row };
}

/** Sobe o router num porto livre; `role` null = sem login. */
async function withServer(
  role: 'owner' | 'admin' | 'analyst' | null,
  run: (url: string, audits: string[][]) => Promise<void>
): Promise<void> {
  const memory = memoryBackend();
  const audits: string[][] = [];
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createBrandRouter({
      store: createBrandStore(memory.backend),
      authenticate: (req, res, next) => {
        if (!role) {
          res.status(401).json({ error: 'Sessão ausente.' });
          return;
        }
        (req as unknown as { authUser: unknown }).authUser = { id: 'user-1', email: 'x@teste.local', aal: 'aal2', sandbox: false };
        next();
      },
      loadRole: async () => role,
      audit: async (_userId, fields) => { audits.push(fields); },
    })
  );
  const server = app.listen(0);
  try {
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/brand`, audits);
  } finally {
    server.close();
  }
}

const json = (body: unknown) => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const upload = (content: Buffer) => ({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(content) });

const cases: TestCase[] = [
  ['imagem: PNG, JPEG, WebP e ICO são reconhecidos pelos primeiros bytes (CA3)', () => {
    assertEqual(detectImageType(PNG), 'image/png', 'png');
    assertEqual(detectImageType(JPEG), 'image/jpeg', 'jpeg');
    assertEqual(detectImageType(WEBP), 'image/webp', 'webp');
    assertEqual(detectImageType(ICO), 'image/x-icon', 'ico');
    for (const bad of [SVG, HTML, Buffer.alloc(0), Buffer.from('RIFF....WAVE')]) assertEqual(detectImageType(bad), null, 'recusado');
  }],
  ['imagem: SVG, HTML renomeado, vazio e acima do limite são recusados (CA3)', async () => {
    for (const bad of [SVG, HTML, Buffer.alloc(0)]) await assertRejects(() => validateBrandImage('logo', bad), /PNG, JPEG, WebP ou ICO/, 'tipo');
    await assertRejects(() => validateBrandImage('logo', bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 512 * 1024 + 1)), /512 KB/, 'logo grande');
    await assertRejects(() => validateBrandImage('favicon', bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 256 * 1024 + 1)), /256 KB/, 'favicon grande');
    assertEqual(validateBrandImage('favicon', ICO), 'image/x-icon', 'favicon ico');
  }],

  ['marca: sem linha na tabela o resultado é exatamente o padrão atual (CA1)', async () => {
    for (const store of [createBrandStore(memoryBackend().backend), createBrandStore(memoryBackend({ broken: true }).backend), createBrandStore(null)]) {
      assertEqual(JSON.stringify(await store.getBrand()), JSON.stringify({ appName: 'Vértice', shortName: 'Vértice', logoUrl: null, faviconUrl: null, version: 0 }), 'padrão');
    }
  }],
  ['marca: nomes com HTML, controle ou fora do tamanho são recusados; salvar invalida o cache (CA2)', async () => {
    const memory = memoryBackend();
    const store = createBrandStore(memory.backend);
    for (const bad of [['<b>Oi</b>', 'Oi'], ['A', 'Oi'], ['x'.repeat(41), 'Oi'], ['Nome\nquebrado', 'Oi'], ['Nome', ''], ['Nome', 'x'.repeat(13)], [null, 'Oi']]) {
      await assertRejects(() => store.saveNames({ appName: bad[0], shortName: bad[1] }, 'u'), /nome/i, `recusar ${JSON.stringify(bad)}`);
    }
    assertEqual((await store.getBrand()).appName, 'Vértice', 'nada foi salvo');
    const saved = await store.saveNames({ appName: '  Nome   Teste ', shortName: ' Teste ' }, 'u');
    assertEqual(saved.appName, 'Nome Teste', 'espaços aparados');
    assertEqual((await store.getBrand()).shortName, 'Teste', 'cache invalidado');
    assert(saved.version > 0, 'versão sobe');
    const before = memory.reads();
    await store.getBrand();
    await store.getBrandName();
    assertEqual(memory.reads(), before, 'leituras seguintes usam o cache');
  }],
  ['marca: imagem nova substitui a antiga, a versão sempre sobe (mesmo após restaurar) e os nomes ficam (CA3)', async () => {
    const memory = memoryBackend();
    const store = createBrandStore(memory.backend);
    await store.saveNames({ appName: 'Nome Teste', shortName: 'Teste' }, 'u');
    const first = await store.saveImage('logo', PNG, 'u');
    const second = await store.saveImage('logo', JPEG, 'u');
    assert(second.version > first.version, 'versão sobe');
    assertEqual(memory.files.size, 1, 'o arquivo antigo foi apagado');
    assertEqual((await store.readImage('logo'))?.type, 'image/jpeg', 'tipo pelos bytes');
    assertEqual(second.appName, 'Nome Teste', 'nomes mantidos');
    assertEqual(second.faviconUrl, null, 'favicon segue o padrão');
    await store.reset();
    assertEqual(memory.files.size, 0, 'restaurar apaga as imagens');
    assertEqual((await store.getBrand()).appName, 'Vértice', 'voltou ao padrão');
    const again = await store.saveImage('logo', PNG, 'u');
    assert(again.version > second.version, 'endereço da imagem nunca se repete');
  }],
  ['marca: sem a tabela, salvar diz que está indisponível', async () => {
    const store = createBrandStore(memoryBackend({ broken: true }).backend);
    await assertRejects(() => store.saveNames({ appName: 'Nome', shortName: 'N' }, 'u'), /indisponível/, 'sem tabela');
    await assertRejects(() => createBrandStore(null).saveNames({ appName: 'Nome', shortName: 'N' }, 'u'), /indisponível/, 'sem Supabase');
  }],

  ['IA: nome que bate com empresa ou termo do Cofre não vai para a IA externa (constituição nº 1)', async () => {
    const terms = ['Comoequetala Soluções Ltda', 'Maria Aparecida', 'Conta corrente principal'];
    assertEqual(brandNameForAi('Vértice', ['Vértice Consultoria']), 'Vértice', 'o padrão sempre vale');
    assertEqual(brandNameForAi('Painel Financeiro', terms), 'Painel Financeiro', 'nome neutro');
    for (const bad of ['Comoequetalá', 'CFO Comoequetalá', 'ComoequetalaCFO', 'Painel da Aparecida', 'Sistema 12.345.678/0001-90']) {
      assertEqual(brandNameForAi(bad, terms), null, bad);
    }
    const store = createBrandStore(memoryBackend({ terms }).backend);
    await store.saveNames({ appName: 'Comoequetalá', shortName: 'CQTL' }, 'u');
    assertEqual(await store.getBrandName(), 'Comoequetalá', 'na tela e nos avisos, o nome vale');
    assertEqual(await store.getAiBrandName(), null, 'para a IA, não');
  }],

  ['páginas: sem personalização nada muda; com nome novo, manifesto e título saem escapados (CA1, CA2, CA5)', () => {
    const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const manifest = JSON.stringify({ name: 'Vértice — Inteligência Financeira', short_name: 'Vértice', start_url: '/' });
    const base = { appName: 'Vértice', shortName: 'Vértice' };
    assertEqual(brandIndexHtml(html, base), html, 'html intacto');
    assertEqual(brandManifest(manifest, base), manifest, 'manifesto intacto');
    const brand = { appName: 'A & "B" $1', shortName: 'A&B' };
    const out = brandIndexHtml(html, brand);
    assert(out.includes('<title>A &amp; &quot;B&quot; $1 — Inteligência Financeira & Viabilidade</title>'), 'título');
    assert(out.includes('property="og:title" content="A &amp; &quot;B&quot; $1 — '), 'og:title');
    assert(out.includes('name="apple-mobile-web-app-title" content="A&amp;B"'), 'nome curto no iOS');
    assert(!out.includes('Vértice'), 'nenhum nome antigo');
    const parsed = JSON.parse(brandManifest(manifest, brand)) as { name: string; short_name: string; start_url: string };
    assertEqual(parsed.name, 'A & "B" $1 — Inteligência Financeira', 'name');
    assertEqual(parsed.short_name, 'A&B', 'short_name');
    assertEqual(parsed.start_url, '/', 'resto mantido');
  }],

  ['textos: com o nome novo, alertas, agenda, CFO e MCP usam o nome; sem ele, os de hoje (CA1, CA7)', () => {
    const item = { date: '2026-12-27', status: 'pending', kind: 'payable', amount: 10, sourceType: 'transaction', companyToken: 'EMP_01', token: 'CTA_01', label: 'x' } as unknown as AgendaItem;
    const overdue = { ...item, status: 'overdue' } as AgendaItem;
    const ctx = {
      periodCurrentLabel: 'dez',
      healthSummary: { healthScore: 80, classification: 'Boa', freeCash: 1, runwayMonths: null, netResultCurrent: 1, netMarginPct: 1, grossRevenueCurrent: 1, grossRevenueCompare: 1, overdueInstallmentsCount: 0, overdueTaxesCount: 0 },
      cashRisk45d: { pendingInflows45d: 0, pendingOutflows45d: 0, debtService45d: 0, taxOutflows45d: 0, projectedCash45d: 0, hasCashRisk45d: false, riskSeverity: 'none' },
    } as unknown as AnonymizedFinancialContext;
    const insight = [{ title: 't', summary: 's', impact: 1 }];
    const texts = (brand?: string) =>
      [
        composeDueTodayMessage([item], false, '2026-12-27', brand),
        composeDueTodayMessage([item], true, '2026-12-27', brand),
        composeOverdueMessage([overdue], false, '2026-12-27', brand),
        composeWeeklySummary(ctx, brand),
        composeCfoCriticalMessage(insight, brand),
        composeBackupFailedMessage('erro', new Date('2026-12-27T10:00:00Z'), brand),
      ].map((m) => JSON.stringify(m));
    for (const text of texts('Nome Teste')) assert(text.includes('Nome Teste ·') && !text.includes('Vértice'), text.slice(0, 120));
    for (const text of texts()) assert(text.includes('Vértice ·'), text.slice(0, 120));
    assertEqual(composeDueTodayMessage([item], false, '2026-12-27')!.subject.startsWith('Vértice · 1 vencimento(s) hoje'), true, 'assunto de hoje');
    assert(calendarEventContent(item, false, 'Nome Teste').description.includes('Abra o Nome Teste'), 'agenda com o nome');
    assert(calendarEventContent(item, false).description.startsWith('Origem: Vértice (transaction)'), 'agenda de hoje');
    for (const kind of ['analysis', 'chat'] as const) {
      assert(cfoSystemInstruction(kind, null, 'Nome Teste').includes('Nome Teste.'), `${kind} com o nome`);
      assert(cfoSystemInstruction(kind, null).includes('Vértice.'), `${kind} de hoje`);
      assert(!cfoSystemInstruction(kind, null, null).includes('Vértice'), `${kind} neutro`);
    }
    assertEqual(privacyNotice('Vértice'), '100% Anonimizado via Cofre Vértice (Zero-Leak Verified)', 'aviso de hoje');
    assertEqual(privacyNotice(null), '100% Anonimizado via Cofre (Zero-Leak Verified)', 'aviso neutro');
    assertEqual(backupFolderName('Vértice'), 'Vértice Backups (cifrados)', 'pasta de hoje');
    assertEqual(backupFolderName('Nome Teste'), 'Nome Teste Backups (cifrados)', 'pasta nova');
  }],
  ['nomes técnicos não mudam (backup, MCP, Stripe, credenciais)', () => {
    assertEqual(BACKUP_FILE_PREFIX, 'vertice-backup-', 'prefixo');
    const read = (path: string) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    assert(read('integrations/backupService.ts').includes("format: 'vertice-backup'"), 'formato');
    assert(read('integrations/backupService.ts').includes('.vtxbak'), 'extensão');
    assert(read('mcpHandler.ts').includes("'vertice-privacy-mcp'"), 'servidor MCP');
  }],

  ['rotas: GET é público e devolve só os cinco campos (CA4)', () =>
    withServer(null, async (url) => {
      const res = await fetch(url);
      assertEqual(res.status, 200, 'sem login lê');
      assertEqual(Object.keys((await res.json()) as object).sort().join(), 'appName,faviconUrl,logoUrl,shortName,version', 'chaves');
      assertEqual((await fetch(`${url}/logo`)).status, 404, 'sem imagem');
    })],
  ['rotas: sem login não altera (401) e analyst recebe 403 (CA4)', async () => {
    for (const [role, status] of [[null, 401], ['analyst', 403]] as const) {
      await withServer(role, async (url, audits) => {
        for (const [path, init] of [['', json({ appName: 'Invasor', shortName: 'x' })], ['/logo', upload(PNG)], ['/favicon', upload(ICO)], ['', { method: 'DELETE' }]] as const) {
          assertEqual((await fetch(url + path, init)).status, status, `${init.method} ${path}`);
        }
        assertEqual(((await (await fetch(url)).json()) as { appName: string }).appName, 'Vértice', 'nada mudou');
        assertEqual(audits.length, 0, 'sem auditoria');
      });
    }
  }],
  ['rotas: administrador salva, envia imagem servida com tipo fixo e restaura, com auditoria (CA2, CA3, CA4)', () =>
    withServer('admin', async (url, audits) => {
      assertEqual((await fetch(url, json({ appName: 'Nome Teste', shortName: 'Teste' }))).status, 200, 'salva nomes');
      assertEqual((await fetch(`${url}/logo`, upload(SVG))).status, 415, 'SVG recusado');
      assertEqual((await fetch(`${url}/favicon`, upload(bytes([0x89, 0x50], 300 * 1024)))).status, 413, 'favicon grande');
      assertEqual((await fetch(`${url}/logo`, upload(PNG))).status, 200, 'logo aceito');
      const brand = (await (await fetch(url)).json()) as { logoUrl: string };
      assert(/^\/api\/brand\/logo\?v=\d+$/.test(brand.logoUrl), brand.logoUrl);
      const image = await fetch(new URL(brand.logoUrl, url));
      assertEqual(image.headers.get('content-type'), 'image/png', 'tipo');
      assertEqual(image.headers.get('x-content-type-options'), 'nosniff', 'nosniff');
      assert(image.headers.get('cache-control')!.includes('immutable'), 'cache longo por versão');
      assert(!(await fetch(`${url}/logo`)).headers.get('cache-control')!.includes('immutable'), 'sem versão, sem cache longo');
      assertEqual((await fetch(url, { method: 'DELETE' })).status, 200, 'restaura');
      assertEqual((await fetch(`${url}/logo`)).status, 404, 'imagem removida');
      assertEqual(audits.map((a) => a.join('+')).join(), 'name+short_name,logo,reset', 'auditoria sem conteúdo');
    })],
];

export async function runBrandTests(): Promise<TestCaseResult[]> {
  return runCases(cases);
}
