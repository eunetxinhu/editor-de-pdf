/* Ferramentas extras: redigir (tarjar), comparar, PDF para Excel, PDF para PowerPoint e preencher formulário */
'use strict';

/* ---------- utilitários de texto ---------- */

/** Lê o texto de uma página do pdf.js e devolve linhas: [{ y, h, cells: [{ x, w, str }] }] (pontos visuais, y para baixo) */
async function pageLines(doc, pageNum) {
    const page = await doc.getPage(pageNum);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = [];
    for (const it of tc.items) {
        if (!it.str || !it.str.trim()) continue;
        const m = pdfjsLib.Util.transform(vp.transform, it.transform);
        const hgt = Math.hypot(m[2], m[3]) || it.height || 10;
        items.push({ x: m[4], y: m[5], w: it.width * vp.scale, h: hgt, str: it.str });
    }
    items.sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(last.y - it.y) <= Math.max(2, it.h * 0.45)) last.items.push(it);
        else lines.push({ y: it.y, h: it.h, items: [it] });
    }
    for (const ln of lines) {
        ln.items.sort((a, b) => a.x - b.x);
        ln.cells = [];
        for (const it of ln.items) {
            const c = ln.cells[ln.cells.length - 1];
            if (c && it.x - (c.x + c.w) < ln.h * 0.6) {
                const gap = it.x - (c.x + c.w);
                c.str += (gap > ln.h * 0.12 && !c.str.endsWith(' ') && !it.str.startsWith(' ') ? ' ' : '') + it.str;
                c.w = it.x + it.w - c.x;
            } else ln.cells.push({ x: it.x, w: it.w, str: it.str });
        }
        ln.cells.forEach(c => c.str = c.str.replace(/\s+/g, ' ').trim());
        ln.text = ln.cells.map(c => c.str).join('  ');
    }
    return { lines, width: vp.width, height: vp.height };
}

/* ============================================================
   Redigir PDF — tarja preta de verdade (rasteriza as páginas marcadas)
   ============================================================ */
const REDACT_PRESETS = {
    cpf: { label: 'CPF', re: /\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g },
    cnpj: { label: 'CNPJ', re: /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g },
    email: { label: 'E-mail', re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
    phone: { label: 'Telefone', re: /(?:\(?\d{2}\)?\s?)?(?:9\s?)?\d{4}[-\s]?\d{4}/g },
};

function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

App.register({
    id: 'redact',
    cat: 'seguranca',
    title: 'Redigir PDF',
    desc: 'Tarje dados sensíveis de verdade: o texto some do arquivo, não só fica escondido.',
    keywords: 'tarjar censurar ocultar apagar cpf dados sensíveis lgpd sigilo preto',
    icon: '<rect x="3" y="9" width="18" height="6" rx="1" fill="currentColor" stroke="none"/><path d="M5 4h14M5 20h14"/>',
    accept: 'pdf',
    view: 'custom',
    actionLabel: 'Aplicar tarjas e salvar',
    doneTitle: 'Dados redigidos',
    next: ['compress', 'protect'],
    defaults: { terms: '', presets: {}, dpi: 200, allPages: true },
    validate: ctx => (ctx.state.items || []).some(i => i.type === 'rect') ? null : 'Marque pelo menos uma área para tarjar.',
    workspace(ctx, ws) {
        new PageEditor(ctx, ws, { mode: 'items', onSelect: it => ctx.state.propsBox && renderItemProps(ctx, ctx.state.propsBox, it) });
    },
    options(ctx) {
        const st = ctx.state, o = ctx.opts;
        st.propsBox = h('div.props');
        renderItemProps(ctx, st.propsBox, null);
        const status = h('span.hint');
        const addRect = (page, x, y, w, hh) => {
            const dup = st.items.some(i => i.page === page && Math.abs(i.x - x) < 1 && Math.abs(i.y - y) < 1 && Math.abs(i.w - w) < 1);
            if (dup) return false;
            st.items.push({ id: 'r' + Math.random().toString(36).slice(2), type: 'rect', fill: '#000000', opacity: 1, page, x, y, w, h: hh });
            return true;
        };
        const find = async () => {
            const patterns = [];
            for (const [k, on] of Object.entries(o.presets)) if (on) patterns.push(REDACT_PRESETS[k].re);
            for (const t of o.terms.split(/[\n;]+/).map(t => t.trim()).filter(Boolean)) patterns.push(new RegExp(escapeRegExp(t), 'gi'));
            if (!patterns.length) return toast('Digite um termo ou marque um tipo de dado.', 'error');
            const doc = ctx.files[0].doc;
            const pages = o.allPages ? Array.from({ length: doc.numPages }, (_, i) => i + 1) : [st.cur + 1];
            let found = 0;
            status.textContent = 'Procurando...';
            for (const n of pages) {
                const page = await doc.getPage(n);
                const vp = page.getViewport({ scale: 1 });
                const tc = await page.getTextContent();
                // junta os trechos de texto da página para achar valores partidos entre trechos
                const parts = [];
                let joined = '';
                for (const it of tc.items) {
                    if (!it.str) { if (it.hasEOL) joined += '\n'; continue; }
                    const m = pdfjsLib.Util.transform(vp.transform, it.transform);
                    parts.push({ start: joined.length, len: it.str.length, m, hgt: Math.hypot(m[2], m[3]) || 10, w: it.width * vp.scale });
                    joined += it.str + (it.hasEOL ? '\n' : '');
                }
                for (const re of patterns) {
                    re.lastIndex = 0;
                    let mm;
                    while ((mm = re.exec(joined))) {
                        if (!mm[0]) { re.lastIndex++; continue; }
                        const s0 = mm.index, e0 = mm.index + mm[0].length;
                        for (const pt of parts) {
                            if (Math.min(e0, pt.start + pt.len) <= Math.max(s0, pt.start)) continue;
                            // cobre o trecho inteiro (com folga): a posição de cada letra é só uma estimativa
                            const [m0, m1, m2, m3, m4, m5] = pt.m;
                            const L = Math.hypot(m0, m1) || 1;
                            const ux = m0 / L * pt.w, uy = m1 / L * pt.w;   // ao longo da linha
                            const corners = [[0, 0], [ux, uy], [m2 * 1.05, m3 * 1.05], [ux + m2 * 1.05, uy + m3 * 1.05],
                                [-m2 * 0.3, -m3 * 0.3], [ux - m2 * 0.3, uy - m3 * 0.3]].map(c => [m4 + c[0], m5 + c[1]]);
                            const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
                            const x0 = Math.min(...xs) - 2, y0 = Math.min(...ys) - 2;
                            if (addRect(n - 1, x0, y0, Math.max(...xs) + 2 - x0, Math.max(...ys) + 2 - y0)) found++;
                        }
                    }
                }
            }
            st.editor.drawItems();
            ctx.updateAction();
            status.textContent = found ? `${found} trecho${found > 1 ? 's' : ''} marcado${found > 1 ? 's' : ''}. Confira nas páginas.` : 'Nada encontrado. PDFs digitalizados (imagem) não têm texto para buscar: marque a área à mão.';
        };
        return h('div', { style: { display: 'grid', gap: '14px' } },
            h('button.btn', {
                type: 'button', onclick: () => {
                    const { w, h: hh } = st.editor.pageSize();
                    st.editor.add({ type: 'rect', fill: '#000000', opacity: 1, x: w * 0.3, y: hh * 0.4, w: w * 0.4, h: 24 });
                },
            }, 'Adicionar tarja na página'),
            F.field('Buscar e tarjar texto', h('textarea.input', {
                rows: 3, placeholder: 'Um termo por linha (ex.: nome da pessoa)',
                oninput: e => o.terms = e.target.value,
            }, o.terms), 'Procura em todas as páginas e marca as ocorrências.'),
            h('div.field', h('span.label', 'Tipos de dado'),
                Object.entries(REDACT_PRESETS).map(([k, p]) => F.check(p.label, !!o.presets[k], v => o.presets[k] = v))),
            F.check('Procurar em todas as páginas', o.allPages, v => o.allPages = v),
            h('button.btn', { type: 'button', onclick: find }, 'Procurar e marcar'),
            status,
            F.note(h('b', 'Como funciona: '), 'as páginas com tarja viram imagem (o texto original dessas páginas é descartado) e os metadados são removidos. As páginas sem tarja não mudam.'),
            st.propsBox);
    },
    async run(ctx) {
        const f = ctx.files[0], st = ctx.state;
        const rects = st.items.filter(i => i.type === 'rect');
        const byPage = new Map();
        rects.forEach(r => byPage.set(r.page, [...(byPage.get(r.page) || []), r]));
        const scale = ctx.opts.dpi / 72;
        const src = await PDF.load(f.bytes);
        const out = await PDFLib.PDFDocument.create();
        for (let i = 0; i < f.pageCount; i++) {
            ctx.progress(i / f.pageCount, `Página ${i + 1} de ${f.pageCount}...`);
            if (byPage.has(i)) {
                const { canvas, base } = await PDF.render(f.doc, i + 1, { scale });
                const c = canvas.getContext('2d');
                c.fillStyle = '#000';
                for (const r of byPage.get(i)) c.fillRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
                const img = await out.embedJpg(await (await canvasToBlob(canvas, 'image/jpeg', 0.9)).arrayBuffer());
                out.addPage([base.width, base.height]).drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
            } else {
                const [p] = await out.copyPages(src, [i]);
                out.addPage(p);
            }
        }
        out.setTitle(''); out.setAuthor(''); out.setSubject(''); out.setKeywords([]); out.setProducer('Editor de PDF'); out.setCreator('Editor de PDF');
        return { blob: pdfBlob(await PDF.save(out)), name: baseName(f.file.name) + '-redigido.pdf' };
    },
});

/* ============================================================
   Comparar PDFs
   ============================================================ */
function diffLines(a, b) {
    const n = a.length, m = b.length;
    if (n * m > 12_000_000) throw new Error('Os documentos são grandes demais para comparar linha a linha.');
    const w = m + 1;
    const t = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
        t[i * w + j] = a[i].text === b[j].text ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
        if (a[i].text === b[j].text) { ops.push({ t: '=', a: a[i], b: b[j] }); i++; j++; }
        else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) ops.push({ t: '-', a: a[i++] });
        else ops.push({ t: '+', b: b[j++] });
    }
    while (i < n) ops.push({ t: '-', a: a[i++] });
    while (j < m) ops.push({ t: '+', b: b[j++] });
    return ops;
}

async function docLines(f) {
    const out = [];
    for (let n = 1; n <= f.pageCount; n++) {
        const { lines } = await pageLines(f.doc, n);
        lines.forEach(l => { if (l.text) out.push({ text: l.text, page: n }); });
    }
    return out;
}

App.register({
    id: 'compare',
    cat: 'extras',
    title: 'Comparar PDFs',
    desc: 'Compare dois PDFs e receba um relatório com o que foi acrescentado e removido.',
    keywords: 'diferença comparar versões revisão texto',
    icon: '<rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/><path d="M12 8v8"/>',
    accept: 'pdf',
    multiple: true,
    sortable: true,
    sortByName: false,
    actionLabel: 'Comparar',
    doneTitle: 'Comparação pronta',
    validate: ctx => ctx.files.length === 2 ? null : (ctx.files.length < 2 ? 'Adicione dois PDFs: o original e o novo.' : 'Deixe só dois PDFs.'),
    options(ctx) {
        return h('div', { style: { display: 'grid', gap: '14px' } },
            F.note(h('b', 'O primeiro arquivo da lista é o original'), ' e o segundo é a versão nova. Use as setas para trocar a ordem.'),
            F.note('A comparação é feita pelo texto, linha a linha. Páginas digitalizadas (imagem) não são comparadas.'));
    },
    async run(ctx) {
        const [fa, fb] = ctx.files;
        ctx.progress(0.1, 'Lendo o texto do original...');
        const A = await docLines(fa);
        ctx.progress(0.35, 'Lendo o texto da versão nova...');
        const B = await docLines(fb);
        ctx.progress(0.6, 'Comparando...');
        const ops = diffLines(A, B);
        const added = ops.filter(o => o.t === '+').length, removed = ops.filter(o => o.t === '-').length;

        ctx.progress(0.85, 'Montando o relatório...');
        const doc = await PDFLib.PDFDocument.create();
        const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
        const bold = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
        const [W, H] = PDF.A4, M = 48, size = 10, lh = 14;
        let page = doc.addPage(PDF.A4), y = H - M;
        const need = n => { if (y - n < M) { page = doc.addPage(PDF.A4); y = H - M; } };
        const rgb = (r, g, b) => PDFLib.rgb(r, g, b);
        const write = (text, { f = font, s = size, color = rgb(0.1, 0.1, 0.1), bg, indent = 0 } = {}) => {
            const words = PDF.safeText(f, text).split(' ');
            const maxW = W - 2 * M - indent;
            let line = '';
            const lines = [];
            for (const w of words) {
                const tryLine = line ? line + ' ' + w : w;
                if (f.widthOfTextAtSize(tryLine, s) > maxW && line) { lines.push(line); line = w; } else line = tryLine;
            }
            lines.push(line);
            for (const l of lines) {
                need(lh);
                if (bg) page.drawRectangle({ x: M - 4, y: y - 4, width: W - 2 * M + 8, height: lh, color: bg });
                page.drawText(l, { x: M + indent, y: y - s + 2, size: s, font: f, color });
                y -= lh;
            }
        };
        write('Comparação de PDFs', { f: bold, s: 18 }); y -= 6;
        write(`Original: ${fa.file.name} (${fa.pageCount} pág.)`);
        write(`Nova versão: ${fb.file.name} (${fb.pageCount} pág.)`);
        write(`${removed} linha(s) removida(s) · ${added} linha(s) acrescentada(s)`, { f: bold }); y -= 8;
        if (!added && !removed) write('Nenhuma diferença de texto encontrada.', { color: rgb(0.1, 0.5, 0.2) });
        let last = -2;
        ops.forEach((op, idx) => {
            if (op.t === '=') return;
            if (idx - last > 1) { y -= 4; }
            last = idx;
            if (op.t === '-') write(`− [orig. p.${op.a.page}] ${op.a.text}`, { bg: rgb(1, 0.9, 0.9), color: rgb(0.65, 0.1, 0.1) });
            else write(`+ [nova p.${op.b.page}] ${op.b.text}`, { bg: rgb(0.88, 0.97, 0.9), color: rgb(0.05, 0.4, 0.15) });
        });
        return { blob: pdfBlob(await PDF.save(doc)), name: 'comparacao.pdf' };
    },
});

/* ============================================================
   PDF para Excel
   ============================================================ */
const xmlEsc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const colName = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };

async function buildXlsx(sheets) {
    const JSZip = await Libs.zip();
    const z = new JSZip();
    z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
    z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
    z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`);
    sheets.forEach((s, i) => {
        const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => v === '' || v == null ? '' : `<c r="${colName(ci)}${ri + 1}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`).join('')}</row>`).join('');
        z.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`);
    });
    return await z.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Distribui as células das linhas em colunas pela posição horizontal */
function layoutColumns(lines) {
    const xs = [];
    lines.forEach(l => l.cells.forEach(c => xs.push(c.x)));
    xs.sort((a, b) => a - b);
    const cols = [];
    for (const x of xs) {
        if (!cols.length || x - cols[cols.length - 1].max > 8) cols.push({ min: x, max: x });
        else cols[cols.length - 1].max = x;
    }
    const colOf = x => cols.findIndex(c => x >= c.min - 4 && x <= c.max + 4);
    return lines.map(l => {
        const row = [];
        l.cells.forEach(c => {
            let ci = colOf(c.x);
            while (row[ci] !== undefined) ci++;
            row[ci] = c.str;
        });
        return Array.from(row, v => v ?? '');
    });
}

App.register({
    id: 'pdf-to-excel',
    cat: 'de-pdf',
    title: 'PDF para Excel',
    desc: 'Extraia tabelas e textos do PDF para uma planilha .xlsx, uma aba por página.',
    keywords: 'xlsx planilha tabela excel converter',
    icon: ICONS.file + '<path d="M9 12l4 5M13 12l-4 5"/>',
    accept: 'pdf',
    multiple: true,
    sortable: false,
    actionLabel: 'Converter para Excel',
    doneTitle: 'Conversão concluída',
    zipName: () => 'pdfs-em-excel.zip',
    defaults: { oneSheet: false },
    options(ctx) {
        return h('div', { style: { display: 'grid', gap: '14px' } },
            F.check('Juntar todas as páginas numa única aba', ctx.opts.oneSheet, v => ctx.opts.oneSheet = v),
            F.note('As colunas são detectadas pela posição do texto na página. Funciona melhor com tabelas simples. PDFs digitalizados (imagem) não têm texto para extrair.'));
    },
    run: ctx => runBatch(ctx, async (f, sub) => {
        const sheets = [];
        let any = false;
        for (let n = 1; n <= f.pageCount; n++) {
            sub.progress((n - 1) / f.pageCount, `Lendo página ${n} de ${f.pageCount}...`);
            const { lines } = await pageLines(f.doc, n);
            const rows = layoutColumns(lines);
            if (rows.length) any = true;
            if (ctx.opts.oneSheet) {
                if (!sheets.length) sheets.push({ name: 'Planilha', rows: [] });
                sheets[0].rows.push(...rows);
            } else sheets.push({ name: `Página ${n}`, rows });
        }
        if (!any) throw new Error('Este PDF não tem texto (parece ser digitalizado), então não há o que extrair.');
        sub.progress(0.95, 'Gerando a planilha...');
        return { blob: await buildXlsx(sheets), name: baseName(f.file.name) + '.xlsx' };
    }),
});

/* ============================================================
   PDF para PowerPoint
   ============================================================ */
LIBS.pptx = CDN + 'pptxgenjs@3.12.0/dist/pptxgen.bundle.js';
SRI[LIBS.pptx] = 'sha384-Cck14aA9cifjYolcnjebXRfWGkz5ltHMBiG4px/j8GS+xQcb7OhNQWZYyWjQ+UwQ';

App.register({
    id: 'pdf-to-ppt',
    cat: 'de-pdf',
    title: 'PDF para PowerPoint',
    desc: 'Transforme cada página do PDF em um slide, como imagem fiel ou com texto editável.',
    keywords: 'pptx powerpoint slides apresentação converter',
    icon: ICONS.file + '<circle cx="12" cy="14" r="2.5"/>',
    accept: 'pdf',
    multiple: true,
    sortable: false,
    actionLabel: 'Converter para PowerPoint',
    doneTitle: 'Conversão concluída',
    zipName: () => 'pdfs-em-powerpoint.zip',
    defaults: { mode: 'image' },
    options(ctx) {
        return h('div', { style: { display: 'grid', gap: '14px' } },
            h('div.field', h('span.label', 'Como montar os slides'),
                F.choices('ppt-mode', [
                    { value: 'image', label: 'Imagem fiel', hint: 'Idêntico ao PDF, mas sem editar o texto.' },
                    { value: 'text', label: 'Texto editável', hint: 'Caixas de texto sobre fundo branco; imagens e desenhos são perdidos.' },
                ], ctx.opts.mode, v => ctx.opts.mode = v)));
    },
    run: ctx => runBatch(ctx, async (f, sub) => {
        await loadScript(LIBS.pptx);
        const first = await f.doc.getPage(1);
        const vp0 = first.getViewport({ scale: 1 });
        const pres = new window.PptxGenJS();
        pres.defineLayout({ name: 'PDF', width: vp0.width / 72, height: vp0.height / 72 });
        pres.layout = 'PDF';
        for (let n = 1; n <= f.pageCount; n++) {
            sub.progress((n - 1) / f.pageCount, `Página ${n} de ${f.pageCount}...`);
            const slide = pres.addSlide();
            if (ctx.opts.mode === 'image') {
                const { canvas, base } = await PDF.render(f.doc, n, { scale: 2 });
                slide.addImage({ data: canvas.toDataURL('image/jpeg', 0.88), x: 0, y: 0, w: base.width / 72, h: base.height / 72 });
            } else {
                const { lines } = await pageLines(f.doc, n);
                for (const l of lines) {
                    if (!l.text) continue;
                    const x0 = l.cells[0].x, x1 = Math.max(...l.cells.map(c => c.x + c.w));
                    slide.addText(l.cells.map(c => c.str).join('   '), {
                        x: x0 / 72, y: (l.y - l.h) / 72, w: Math.max(0.5, (x1 - x0 + 12) / 72), h: (l.h * 1.25) / 72,
                        fontSize: Math.max(6, Math.round(l.h * 0.9)), margin: 0, valign: 'top', wrap: false,
                    });
                }
            }
        }
        sub.progress(0.97, 'Gerando o arquivo...');
        const blob = await pres.write({ outputType: 'blob' });
        return { blob, name: baseName(f.file.name) + '.pptx' };
    }),
});

/* ============================================================
   Preencher formulário (campos AcroForm)
   ============================================================ */
function fieldKind(fd) {
    const L = PDFLib;
    if (fd instanceof L.PDFTextField) return 'text';
    if (fd instanceof L.PDFCheckBox) return 'check';
    if (fd instanceof L.PDFDropdown) return 'dropdown';
    if (fd instanceof L.PDFRadioGroup) return 'radio';
    if (fd instanceof L.PDFOptionList) return 'list';
    return null;
}

App.register({
    id: 'fill-form',
    cat: 'editar',
    title: 'Preencher formulário',
    desc: 'Preencha os campos de um PDF com formulário (texto, caixas de seleção, listas).',
    keywords: 'formulário campos preencher acroform checkbox',
    icon: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h4"/>',
    accept: 'pdf',
    actionLabel: 'Salvar formulário',
    doneTitle: 'Formulário preenchido',
    next: ['sign', 'protect', 'compress'],
    defaults: { flatten: false },
    async onFiles(ctx) {
        const st = ctx.state;
        st.fields = null;
        st.values = {};
        const f = ctx.files[0];
        if (!f) return;
        try {
            const doc = await PDF.load(f.bytes);
            st.fields = doc.getForm().getFields().map(fd => {
                const kind = fieldKind(fd);
                if (!kind) return null;
                const e = { name: fd.getName(), kind, options: [], value: '', multi: false };
                if (kind === 'text') e.value = fd.getText() || '';
                else if (kind === 'check') e.value = fd.isChecked();
                else if (kind === 'dropdown' || kind === 'radio' || kind === 'list') {
                    e.options = fd.getOptions();
                    const s = fd.getSelected();
                    e.multi = typeof fd.isMultiselect === 'function' && fd.isMultiselect();
                    // campos de seleção múltipla guardam todas as opções marcadas
                    e.value = e.multi ? (Array.isArray(s) ? s : s ? [s] : []) : ((Array.isArray(s) ? s[0] : s) || '');
                }
                st.values[e.name] = e.value;
                return e;
            }).filter(Boolean);
        } catch (e) { st.fields = []; }
    },
    validate: ctx => ctx.state.fields?.length ? null : 'Este PDF não tem campos de formulário. Use "Editar PDF" para escrever sobre ele.',
    options(ctx) {
        const st = ctx.state, o = ctx.opts;
        const list = (st.fields || []).map(fd => {
            const v = st.values;
            let ctl;
            if (fd.kind === 'text') ctl = F.text(v[fd.name], x => v[fd.name] = x);
            else if (fd.kind === 'check') return F.check(fd.name, v[fd.name], x => v[fd.name] = x);
            else if (fd.multi) ctl = h('select.input', {
                multiple: true, size: Math.min(6, fd.options.length || 1),
                onchange: e => v[fd.name] = Array.from(e.target.selectedOptions, o => o.value),
            }, fd.options.map(x => h('option', { value: x, selected: v[fd.name].includes(x) }, x)));
            else ctl = F.select([{ value: '', label: '—' }, ...fd.options.map(x => ({ value: x, label: x }))], v[fd.name], x => v[fd.name] = x);
            return F.field(fd.name, ctl);
        });
        return h('div', { style: { display: 'grid', gap: '14px' } },
            st.fields?.length ? h('span.hint', `${st.fields.length} campo${st.fields.length > 1 ? 's' : ''} encontrado${st.fields.length > 1 ? 's' : ''}`) : null,
            h('div', { style: { display: 'grid', gap: '12px', maxHeight: '50vh', overflow: 'auto', paddingRight: '4px' } }, list),
            F.check('Achatar (os campos deixam de ser editáveis)', o.flatten, v => o.flatten = v));
    },
    workspace: undefined,
    async run(ctx) {
        const st = ctx.state, f = ctx.files[0];
        const doc = await PDF.load(f.bytes);
        const form = doc.getForm();
        for (const fd of st.fields) {
            const field = form.getField(fd.name), v = st.values[fd.name];
            if (fd.kind === 'text') {
                const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
                field.setText(PDF.safeText(font, v || '') || undefined);
            } else if (fd.kind === 'check') v ? field.check() : field.uncheck();
            else if (fd.multi) { if (v.length) field.select(v); else field.clear(); }
            else if (v) field.select(v);
        }
        const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
        form.updateFieldAppearances(font);
        if (ctx.opts.flatten) form.flatten();
        return { blob: pdfBlob(await PDF.save(doc)), name: baseName(f.file.name) + '-preenchido.pdf' };
    },
});
