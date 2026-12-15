/* Testes ponta a ponta: abre cada ferramenta no Chromium, envia arquivos de teste,
   executa e confere o arquivo baixado. Uso: npm test  (precisa de internet, por causa do CDN). */
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('./server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-pdf-'));
const results = [];
let browser, page, base;

/** Cria os arquivos de teste dentro do navegador (usa as bibliotecas do próprio site) */
async function makeFixtures() {
    const data = await page.evaluate(async () => {
        const mk = async (k, pages) => {
            const d = await PDFLib.PDFDocument.create();
            const f = await d.embedFont(PDFLib.StandardFonts.Helvetica);
            const fb = await d.embedFont(PDFLib.StandardFonts.HelveticaBold);
            for (let i = 0; i < pages; i++) {
                const p = d.addPage([595, 842]);
                p.drawText(`Documento ${k} pagina ${i + 1}`, { x: 50, y: 700, size: 24, font: f });
                p.drawText('CPF 123.456.789-09 segredo', { x: 50, y: 650, size: 14, font: f });
                // valor partido em dois trechos de texto
                p.drawText('CPF 987.654.', { x: 50, y: 600, size: 14, font: f });
                p.drawText('321-00', { x: 50 + f.widthOfTextAtSize('CPF 987.654.', 14), y: 600, size: 14, font: fb });
            }
            return Array.from(await d.save());
        };
        const a = await mk('A', 3), b = await mk('B', 3);
        // versão alterada, para a comparação
        const d = await PDFLib.PDFDocument.create();
        const f = await d.embedFont(PDFLib.StandardFonts.Helvetica);
        const p = d.addPage([595, 842]);
        p.drawText('Documento A pagina 1', { x: 50, y: 700, size: 24, font: f });
        p.drawText('Texto totalmente novo', { x: 50, y: 650, size: 14, font: f });
        const changed = Array.from(await d.save());
        // só um CPF partido em dois trechos (fontes diferentes), para testar a busca entre trechos
        const sd = await PDFLib.PDFDocument.create();
        const sf = await sd.embedFont(PDFLib.StandardFonts.Helvetica), sb = await sd.embedFont(PDFLib.StandardFonts.HelveticaBold);
        const sp = sd.addPage([595, 842]);
        sp.drawText('CPF 987.654.', { x: 50, y: 600, size: 14, font: sf });
        sp.drawText('321-00', { x: 50 + sf.widthOfTextAtSize('CPF 987.654.', 14), y: 600, size: 14, font: sb });
        const splitBytes = Array.from(await sd.save());
        // texto proporcional: o termo fica no meio de um trecho com letras de larguras bem diferentes
        const pd = await PDFLib.PDFDocument.create();
        const pf = await pd.embedFont(PDFLib.StandardFonts.Helvetica);
        pd.addPage([595, 842]).drawText('WWWW iiii SEGREDO llll MMMM', { x: 50, y: 600, size: 20, font: pf });
        const propBytes = Array.from(await pd.save());
        // formulário
        const fd = await PDFLib.PDFDocument.create();
        const fp = fd.addPage([595, 842]);
        const form = fd.getForm();
        form.createTextField('nome').addToPage(fp, { x: 50, y: 700, width: 200, height: 24 });
        form.createCheckBox('aceito').addToPage(fp, { x: 50, y: 650, width: 18, height: 18 });
        const ol = form.createOptionList('cores');
        ol.addOptions(['azul', 'verde', 'rosa']);
        ol.enableMultiselect();
        ol.select(['azul', 'rosa']);
        ol.addToPage(fp, { x: 50, y: 560, width: 120, height: 60 });
        const formBytes = Array.from(await fd.save());
        // imagem
        const c = document.createElement('canvas');
        c.width = 200; c.height = 100;
        const x = c.getContext('2d');
        x.fillStyle = 'tomato'; x.fillRect(0, 0, 200, 100);
        const png = c.toDataURL('image/png').split(',')[1];
        // docx
        const docx = await Libs.docx();
        const wd = new docx.Document({ sections: [{ children: [new docx.Paragraph('Olá mundo')] }] });
        const dx = Array.from(new Uint8Array(await (await docx.Packer.toBlob(wd)).arrayBuffer()));
        return { a, b, changed, formBytes, splitBytes, propBytes, png, dx };
    });
    const w = (n, buf) => { const p = path.join(tmp, n); fs.writeFileSync(p, buf); return p; };
    return {
        a: w('a.pdf', Buffer.from(data.a)), b: w('b.pdf', Buffer.from(data.b)),
        prop: w('prop.pdf', Buffer.from(data.propBytes)), split: w('split.pdf', Buffer.from(data.splitBytes)), changed: w('alterado.pdf', Buffer.from(data.changed)), form: w('form.pdf', Buffer.from(data.formBytes)),
        png: w('foto.png', Buffer.from(data.png, 'base64')), docx: w('texto.docx', Buffer.from(data.dx)),
    };
}

/** Abre a ferramenta, envia os arquivos, ajusta opções, executa e devolve o arquivo baixado */
async function runTool(id, files, setup) {
    const pg = await browser.newPage({ acceptDownloads: true });
    const errors = [];
    pg.on('pageerror', e => errors.push(e.message));
    try {
        await pg.goto(`${base}/#/${id}`);
        await pg.locator('input[type=file]').first().setInputFiles(files);
        await pg.locator('.panel .btn-primary.btn-big').waitFor({ timeout: 30000 });
        await pg.waitForTimeout(800);
        if (setup) await setup(pg);
        const [dl] = await Promise.all([
            pg.waitForEvent('download', { timeout: 60000 }),
            pg.locator('.panel .btn-primary.btn-big').click(),
        ]);
        const out = path.join(tmp, 'out-' + id + '-' + dl.suggestedFilename());
        await dl.saveAs(out);
        const buf = fs.readFileSync(out);
        if (errors.length) throw new Error('Erro de JavaScript: ' + errors[0]);
        return { name: dl.suggestedFilename(), buf, pg };
    } catch (e) {
        const msg = await pg.locator('.toast.error, .batch-errors, .error').first().innerText({ timeout: 500 }).catch(() => '');
        await pg.close();
        throw new Error(e.message.split('\n')[0] + (msg ? ` [${msg}]` : ''));
    }
}

/** Abre o PDF baixado no navegador e devolve { pages, text } */
async function inspectPdf(buf) {
    return await page.evaluate(async bytes => {
        const u8 = new Uint8Array(bytes);
        const doc = await PDF.open(u8);
        let text = '';
        for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map(t => t.str).join(' ') + '\n';
        return { pages: doc.numPages, text };
    }, Array.from(buf));
}

const isZip = buf => buf.slice(0, 2).toString() === 'PK';
const check = (cond, msg) => { if (!cond) throw new Error(msg); };

async function test(name, fn) {
    const t0 = Date.now();
    try { await fn(); results.push({ name, ok: true }); console.log(`  ok   ${name} (${Date.now() - t0} ms)`); }
    catch (e) { results.push({ name, ok: false, err: e.message }); console.log(`  FALHA ${name}\n        ${e.message}`); }
}

(async () => {
    const server = createServer();
    await new Promise(r => server.listen(0, r));
    base = `http://localhost:${server.address().port}`;
    browser = await chromium.launch();
    page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(base + '/');
    await page.waitForFunction(() => typeof App !== 'undefined' && App.tools.length > 0 && window.PDFLib && window.pdfjsLib, null, { timeout: 30000 });
    const F = await makeFixtures();

    console.log('Testes:');
    await test('tela inicial lista todas as ferramentas', async () => {
        const n = await page.evaluate(() => App.tools.length);
        const tiles = await page.locator('a.tile').count();
        check(n >= 26 && tiles === n, `ferramentas=${n} cartões=${tiles}`);
    });
    await test('busca filtra ferramentas', async () => {
        await page.locator('input[type=search]').fill('comprimir');
        check((await page.locator('a.tile').count()) >= 1, 'busca sem resultado');
        await page.locator('input[type=search]').fill('');
    });
    await test('tema escuro alterna', async () => {
        await page.locator('#theme-toggle').click();
        await page.waitForTimeout(800);
        const t = await page.evaluate(() => document.documentElement.dataset.theme);
        check(t === 'dark' || t === 'light', 'tema não aplicado');
    });
    await test('fontes são locais (sem Google Fonts)', async () => {
        const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
        check(!/fonts\.googleapis|fonts\.gstatic/.test(html), 'index.html ainda usa Google Fonts');
    });

    const pdfOut = async (id, files, setup, pages) => {
        const r = await runTool(id, files, setup);
        const info = await inspectPdf(r.buf);
        if (pages != null) check(info.pages === pages, `esperava ${pages} páginas, veio ${info.pages}`);
        await r.pg.close();
        return info;
    };
    const anyOut = async (id, files, setup, validate) => {
        const r = await runTool(id, files, setup);
        check(r.buf.length > 100, 'arquivo vazio');
        validate?.(r);
        await r.pg.close();
        return r;
    };
    const pickFirstPage = async pg => { await pg.locator('.page-card.clickable').first().click(); };

    await test('juntar', () => pdfOut('merge', [F.a, F.b], null, 6));
    await test('dividir', () => anyOut('split', F.a, null, r => check(isZip(r.buf) || r.name.endsWith('.pdf'), 'saída inesperada')));
    await test('remover páginas', () => pdfOut('remove-pages', F.a, pickFirstPage, 2));
    await test('extrair páginas', () => pdfOut('extract', F.a, pickFirstPage, 1));
    await test('organizar', () => pdfOut('organize', F.a, null, 3));
    await test('girar', () => pdfOut('rotate', F.a, pickFirstPage, 3));
    await test('comprimir', () => pdfOut('compress', F.a, null, 3));
    await test('reparar', () => pdfOut('repair', F.a, null, 3));
    await test('imagem para PDF', () => pdfOut('jpg-to-pdf', F.png, null, 1));
    await test('Word para PDF', async () => {
        const info = await pdfOut('word-to-pdf', F.docx);
        check(/Ol/.test(info.text), 'texto do Word não apareceu no PDF');
    });
    await test('PDF para imagem', () => anyOut('pdf-to-jpg', F.a));
    await test('PDF para Word', () => anyOut('pdf-to-word', F.a, null, r => check(r.name.endsWith('.docx') && isZip(r.buf), 'não é .docx')));
    await test('marca d\'água', () => pdfOut('watermark', F.a, null, 3));
    await test('números de página', () => pdfOut('page-numbers', F.a, null, 3));
    await test('recortar', () => pdfOut('crop', F.a, null, 3));
    await test('gerar contrato', () => pdfOut('contract', [F.a, F.png], null, 4));
    await test('converter imagem', () => anyOut('image-convert', F.png));

    let protectedFile;
    await test('proteger com senha', async () => {
        const r = await runTool('protect', F.a, async pg => {
            await pg.locator('input[type=password]').nth(0).fill('segredo123');
            await pg.locator('input[type=password]').nth(1).fill('segredo123');
        });
        protectedFile = path.join(tmp, 'protegido.pdf');
        fs.writeFileSync(protectedFile, r.buf);
        await r.pg.close();
        const opens = await page.evaluate(async b => { try { await PDF.open(new Uint8Array(b)); return true; } catch (e) { return false; } }, Array.from(r.buf));
        check(!opens, 'o PDF protegido abriu sem senha');
    });
    await test('desbloquear com senha', async () => {
        const info = await pdfOut('unlock', protectedFile, async pg => { await pg.locator('input[type=password]').first().fill('segredo123'); }, 3);
        check(info.pages === 3, 'páginas perdidas');
    });

    /* ----- ferramentas novas ----- */
    await test('redigir: tarja de CPF remove o texto', async () => {
        const info = await pdfOut('redact', F.a, async pg => {
            await pg.getByLabel('CPF').check();
            await pg.getByRole('button', { name: 'Procurar e marcar' }).click();
            await pg.getByText(/trechos? marcados?/).waitFor({ timeout: 15000 });
        }, 3);
        check(!/123\.456\.789/.test(info.text), 'o CPF continuou no PDF');
        check(!/987\.654/.test(info.text), 'o CPF partido em dois trechos continuou no PDF');
    });
    await test('redigir: acha valor partido entre trechos de texto', async () => {
        const info = await pdfOut('redact', F.split, async pg => {
            await pg.getByLabel('CPF').check();
            await pg.getByRole('button', { name: 'Procurar e marcar' }).click();
            await pg.getByText(/trechos? marcados?|Nada encontrado/).waitFor({ timeout: 15000 });
        }, 1);
        check(!/987\.654/.test(info.text), 'o CPF partido continuou no PDF');
    });
    await test('redigir: a tarja cobre o trecho inteiro, sem sobrar pixels', async () => {
        const r = await runTool('redact', F.prop, async pg => {
            await pg.locator('.panel textarea').fill('SEGREDO');
            await pg.getByRole('button', { name: 'Procurar e marcar' }).click();
            await pg.getByText(/trechos? marcados?/).waitFor({ timeout: 15000 });
        });
        const light = await page.evaluate(async b => {
            const doc = await PDF.open(new Uint8Array(b));
            const { canvas } = await PDF.render(doc, 1, { scale: 1 });
            const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
            // faixa do texto (y = 600 → linha 842-600 = 242 na tela), de x = 50 até o fim da frase
            let bright = 0;
            for (let y = 225; y < 246; y++) for (let x = 52; x < 300; x++) if (d[(y * canvas.width + x) * 4] > 128) bright++;
            return bright;
        }, Array.from(r.buf));
        await r.pg.close();
        check(light < 40, `sobraram ${light} pixels claros na área do texto`);
    });
    await test('comparar PDFs', async () => {
        const info = await pdfOut('compare', [F.a, F.changed]);
        check(/Texto totalmente novo/.test(info.text) && /removida/.test(info.text), 'relatório sem as diferenças');
    });
    await test('PDF para Excel', () => anyOut('pdf-to-excel', F.a, null, async r => {
        check(r.name.endsWith('.xlsx') && isZip(r.buf), 'não é .xlsx');
        check(r.buf.includes(Buffer.from('xl/worksheets/sheet1.xml')), 'planilha sem abas');
    }));
    await test('PDF para PowerPoint', () => anyOut('pdf-to-ppt', F.a, null, r => check(r.name.endsWith('.pptx') && isZip(r.buf), 'não é .pptx')));
    await test('preencher formulário', async () => {
        const r = await runTool('fill-form', F.form, async pg => {
            await pg.locator('.panel input[type=text]').first().fill('Maria da Silva');
            await pg.getByLabel('aceito').check();
        });
        const vals = await page.evaluate(async b => {
            const f = (await PDFLib.PDFDocument.load(new Uint8Array(b))).getForm();
            return { nome: f.getTextField('nome').getText(), aceito: f.getCheckBox('aceito').isChecked(), cores: f.getOptionList('cores').getSelected() };
        }, Array.from(r.buf));
        await r.pg.close();
        check(vals.nome === 'Maria da Silva' && vals.aceito === true && vals.cores.length === 2 && vals.cores.includes('azul') && vals.cores.includes('rosa'), 'campos não foram preenchidos: ' + JSON.stringify(vals));
    });

    await browser.close();
    server.close();
    const failed = results.filter(r => !r.ok);
    if (pageErrors.length) console.log('\nErros de JavaScript na página inicial:', pageErrors);
    console.log(`\n${results.length - failed.length}/${results.length} testes passaram.`);
    process.exit(failed.length || pageErrors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
