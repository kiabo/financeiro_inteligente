/** Spec 005: marca no navegador (padrões, resposta do servidor, cache, título e aviso de fundo opaco). */
import { assert, assertEqual, assertRejects, runCases, type TestCase, type TestCaseResult } from '../../../../scripts/testHarness';
import {
  DEFAULT_BRAND,
  documentTitle,
  fetchBrand,
  hasOpaqueBackground,
  parseBrand,
  readCachedBrand,
  saveBrand,
  writeCachedBrand,
} from '../brandApi';

const CUSTOM = { appName: 'Nome Teste', shortName: 'Teste', logoUrl: '/api/brand/logo?v=3', faviconUrl: null, version: 3 };

const memoryStorage = () => {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

const answering = (status: number, body: string) => (async () => new Response(body, { status })) as unknown as typeof fetch;

const pixels = (width: number, height: number, alpha: (x: number, y: number) => number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[(y * width + x) * 4 + 3] = alpha(x, y);
  return data;
};

const cases: TestCase[] = [
  ['marca: resposta válida é aceita; incompleta ou com endereço de fora é ignorada (CA1, CA5)', () => {
    assertEqual(JSON.stringify(parseBrand(CUSTOM)), JSON.stringify(CUSTOM), 'válida');
    for (const bad of [null, 'x', {}, { ...CUSTOM, appName: '' }, { ...CUSTOM, version: '3' }, { ...CUSTOM, logoUrl: 'https://fora.example/x.png' }, { ...CUSTOM, faviconUrl: 'javascript:alert(1)' }]) {
      assertEqual(parseBrand(bad), null, JSON.stringify(bad));
    }
  }],
  ['marca: sem resposta do servidor não há troca (CA1)', async () => {
    const offline = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    for (const fetcher of [offline, answering(500, '{}'), answering(200, '<!doctype html>')]) assertEqual(await fetchBrand(fetcher), null, 'ignorada');
    assertEqual((await fetchBrand(answering(200, JSON.stringify(CUSTOM))))?.appName, 'Nome Teste', 'aceita');
    assertEqual(DEFAULT_BRAND.appName, 'Vértice', 'padrão atual');
  }],
  ['marca: o cache do navegador guarda só nomes e versão (CA5)', () => {
    const storage = memoryStorage();
    assertEqual(JSON.stringify(readCachedBrand(storage)), JSON.stringify(DEFAULT_BRAND), 'vazio → padrão');
    writeCachedBrand(storage, CUSTOM);
    assertEqual([...storage.data.values()][0], JSON.stringify({ appName: 'Nome Teste', shortName: 'Teste', version: 3 }), 'sem imagens');
    assertEqual(readCachedBrand(storage).appName, 'Nome Teste', 'lido');
    storage.data.set([...storage.data.keys()][0]!, '{quebrado');
    assertEqual(readCachedBrand(storage).appName, 'Vértice', 'corrompido → padrão');
    assertEqual(readCachedBrand(null).appName, 'Vértice', 'sem armazenamento');
  }],
  ['marca: título da aba com e sem tela (CA2)', () => {
    assertEqual(documentTitle('Vértice', null), 'Vértice — Inteligência Financeira & Viabilidade', 'igual ao index.html');
    assertEqual(documentTitle('Nome Teste', 'Visão Geral'), 'Visão Geral · Nome Teste', 'tela');
  }],
  ['marca: se a imagem é recusada depois do nome salvo, a mensagem diz isso (CA3)', async () => {
    const applied: string[] = [];
    const api = {
      names: async (appName: string) => ({ ...CUSTOM, appName }),
      image: async () => {
        throw new Error('Envie uma imagem PNG, JPEG, WebP ou ICO.');
      },
    };
    await assertRejects(
      () => saveBrand({ appName: 'Novo', shortName: 'N', logo: new Blob(['x']), favicon: null }, (b) => applied.push(b.appName), api),
      /O nome foi salvo, mas a imagem não\. Envie uma imagem/,
      'mensagem'
    );
    assertEqual(applied.join(), 'Novo', 'o nome salvo aparece na tela');
    await saveBrand({ appName: 'Outro', shortName: 'N', logo: null, favicon: null }, (b) => applied.push(b.appName), api);
    assertEqual(applied.join(), 'Novo,Outro', 'sem arquivo, só os nomes');
  }],

  ['logo: aviso de fundo opaco olha os quatro cantos (CA6)', () => {
    assert(hasOpaqueBackground(pixels(4, 4, () => 255), 4, 4), 'retângulo opaco');
    assert(!hasOpaqueBackground(pixels(4, 4, (x, y) => (x === 0 && y === 0 ? 0 : 255)), 4, 4), 'canto transparente');
    assert(!hasOpaqueBackground(pixels(4, 4, (x, y) => (x > 0 && x < 3 && y > 0 && y < 3 ? 255 : 0)), 4, 4), 'fundo transparente');
    assert(!hasOpaqueBackground(new Uint8ClampedArray(0), 0, 0), 'imagem vazia');
  }],
];

export async function runClientBrandTests(): Promise<TestCaseResult[]> {
  return runCases(cases);
}
