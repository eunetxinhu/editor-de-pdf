# Editor de PDF

![Tela inicial do Editor de PDF](docs/screenshot.webp)

**Usar agora:** https://eunetxinhu.github.io/editor-de-pdf/

Ferramentas de PDF no estilo do iLovePDF, só que **100% no navegador**: nenhum arquivo é enviado para servidor. Basta abrir o `index.html` (ou publicar no GitHub Pages).

## Ferramentas

| Categoria | Ferramentas |
|---|---|
| Organizar | Juntar PDF · Dividir PDF · Remover páginas · Extrair páginas · Organizar PDF (arrastar, girar, duplicar, excluir, página em branco, juntar páginas de vários PDFs) · Girar PDF |
| Otimizar | Comprimir PDF (leve / recomendada / forte mantendo o texto, ou máxima rasterizando) · Reparar PDF |
| Converter para PDF | Imagem para PDF (A4, Carta ou tamanho da imagem; orientação e margem) · Word para PDF |
| Converter de PDF | PDF para imagem (JPG/PNG, 96/150/300 dpi) · PDF para Word (.docx editável) · PDF para Excel (.xlsx, uma aba por página) · PDF para PowerPoint (imagem fiel ou texto editável) |
| Editar | Marca d'água (texto ou imagem, mosaico, inclinação, transparência) · Números de página · Assinar PDF (desenhar, digitar ou enviar imagem) · Editar PDF (texto, imagem, cobrir, destacar) · Recortar PDF · Preencher formulário (campos AcroForm) |
| Segurança | Proteger PDF (AES-256, com restrições de impressão/cópia/edição) · Desbloquear PDF · Redigir PDF (tarja preta de verdade, com busca por termo, CPF, CNPJ, e-mail e telefone) |
| Outras | Gerar contrato (junta PDFs e fotos com o nome do beneficiário) · Converter imagem (JPG/PNG/WEBP, redimensionar) · Comparar PDFs (relatório das diferenças de texto) |

Destaques:

- **Vários arquivos de uma vez** em Comprimir, Reparar, Proteger, Desbloquear, PDF para imagem, PDF para Word e Word para PDF (o resultado sai em .zip; se um arquivo falhar, os outros seguem).
- **Comprimir** recomprime JPEGs e também imagens sem perdas (tipo PNG) dentro do PDF, e pode remover metadados.
- **Juntar** cria marcadores com o nome de cada arquivo e pode inserir páginas em branco para impressão frente e verso.
- **Editar** tem desfazer/refazer (Ctrl+Z / Ctrl+Y), duplicar (Ctrl+D), marcas ✓ e ✗ para formulários e desenho à mão livre.
- **Assinar** guarda as assinaturas no navegador (localStorage) para as próximas vezes.
- **PDF para Word** mantém negrito, itálico e alinhamento centralizado/justificado.
- Arquivos podem ser colados com **Ctrl+V** em qualquer ferramenta.

Depois de processar, a tela de resultado permite **continuar com o mesmo arquivo** em outra ferramenta (ex.: juntar → comprimir → proteger).

## Como funciona

- **[pdf-lib](https://pdf-lib.js.org/)**: criar e modificar PDFs.
- **[PDF.js](https://mozilla.github.io/pdf.js/)**: miniaturas, pré-visualização, leitura de texto e rasterização.
- **[qpdf](https://github.com/neslinesli93/qpdf-wasm)** (WebAssembly): senha, desbloqueio, reparo e otimização sem perdas.
- **[JSZip](https://stuk.github.io/jszip/)**, **[docx](https://docx.js.org/)**, **[mammoth](https://github.com/mwilliamson/mammoth.js)**, **[jsPDF](https://github.com/parallax/jsPDF)** + **html2canvas**: zip, Word e conversão de .docx.

As bibliotecas vêm de CDN (jsDelivr) com verificação de integridade (SRI). As fontes são hospedadas no próprio projeto (`assets/fonts`). Só pdf-lib e PDF.js carregam no início; as outras são baixadas quando a ferramenta é usada.

## Estrutura

```
index.html
assets/css/app.css         estilos (tema claro/escuro)
assets/js/core.js          utilitários, bibliotecas sob demanda, funções de PDF
assets/js/ui.js            rotas, tela inicial, página de ferramenta, grade de páginas
assets/js/editor.js        editor visual (assinar, editar, recortar) e janela de assinatura
assets/js/tools/*.js       uma ferramenta = um App.register({...})
assets/fonts, assets/css/fonts.css   fontes locais
tests/e2e.js               testes ponta a ponta (Playwright)
```

Para criar uma ferramenta nova, registre um objeto com `id`, `cat`, `title`, `accept`, `options(ctx)` e `run(ctx)` (que devolve `{ blob, name }` ou uma lista deles, que vira .zip automaticamente).

## Desenvolvimento e testes

```bash
npm install
npx playwright install chromium
npm start        # servidor local em http://localhost:8080
npm test         # abre cada ferramenta no Chromium e confere o arquivo gerado
```

Os testes rodam a cada push pelo GitHub Actions (`.github/workflows/test.yml`). Ao criar uma ferramenta nova, acrescente um teste em `tests/e2e.js`.

Acessibilidade: link "Pular para o conteúdo", foco visível, grades de páginas navegáveis por teclado (setas movem o foco, Enter/Espaço marcam, Alt + setas reordenam em Organizar) e janela de assinatura com foco preso e retorno do foco.

## Licença

[MIT](LICENSE). As fontes (Plus Jakarta Sans, Caveat, Dancing Script, Homemade Apple) são distribuídas sob a licença SIL OFL.

## Limitações conhecidas

- PDF para Word extrai o texto em parágrafos; colunas e tabelas complexas podem precisar de ajuste. PDFs digitalizados entram como imagem (não há OCR).
- Word para PDF simplifica fontes especiais e layouts elaborados.
- "Cobrir" no Editar esconde visualmente, mas o texto original continua no arquivo. Para sigilo real, use **Redigir PDF**.
- Redigir PDF transforma em imagem as páginas tarjadas; a busca automática só acha texto selecionável (não vale para PDFs digitalizados).
- Comparar PDFs olha só o texto; PDF para Excel detecta colunas pela posição do texto.
