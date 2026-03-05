/* ══════════════════════════════════════════════════════
   MiniCompiler  –  Frontend Application (app.js)
   16 Optimization Techniques, 2 Languages (C / Java)
══════════════════════════════════════════════════════ */

// ── DATA: 16 Techniques ────────────────────────────────
const TECHNIQUES = [
    // ── Scalar (8) ──
    {
        id: 'constant-propagation', num: 1, cat: 'scalar', name: 'Constant Propagation', icon: '🔗', color: '#6366f1',
        desc: 'Substitute variables whose values are known constants into subsequent expressions.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `int main() {\n    int a = 100;\n    int b = a + 50;\n    return b;\n}`,
        exJava: `public class Main {\n  public static void main(String[] args) {\n    int a = 100;\n    int b = a + 50;\n    System.out.println(b);\n  }\n}`
    },

    {
        id: 'constant-folding', num: 2, cat: 'scalar', name: 'Constant Folding', icon: '⚡', color: '#8b5cf6',
        desc: 'Evaluate constant arithmetic expressions at compile time rather than at runtime.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `int main() {\n    int x = 50 * 4;\n    return x;\n}`,
        exJava: `public class Main {\n  public static void main(String[] args) {\n    int x = 50 * 4;\n    System.out.println(x);\n  }\n}`
    },

    {
        id: 'algebraic-simplification', num: 3, cat: 'scalar', name: 'Algebraic Simplification', icon: '🔢', color: '#06b6d4',
        desc: 'Apply algebraic identity rules: x+0=x, x*1=x, x*0=0, x-0=x, x/1=x.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `int main() {\n    int x = 10;\n    int y = x * 1;\n    int z = y + 0;\n    return z;\n}`,
        exJava: `public class Main {\n  public static void main(String[] args) {\n    int x = 10;\n    int y = x * 1;\n    int z = y + 0;\n    System.out.println(z);\n  }\n}`
    },

    {
        id: 'strength-reduction', num: 4, cat: 'scalar', name: 'Strength Reduction', icon: '💪', color: '#ec4899',
        desc: 'Replace expensive operations with cheaper ones: multiplication by power-of-2 → left shift.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `int main() {\n    int x = 10;\n    return x * 8;\n}`,
        exJava: `public class Main {\n  public static void main(String[] args) {\n    int x = 10;\n    System.out.println(x * 8);\n  }\n}`
    },

    {
        id: 'copy-propagation', num: 5, cat: 'scalar', name: 'Copy Propagation', icon: '📋', color: '#14b8a6',
        desc: 'If y = x, replace uses of y with x directly, allowing y\'s definition to become dead code.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `int main() {\n    int a = 5;\n    int b = a;\n    int c = b + 3;\n    return c;\n}`,
        exJava: `public class Main {\n  public static void main(String[] args) {\n    int a = 5;\n    int b = a;\n    int c = b + 3;\n    System.out.println(c);\n  }\n}`
    },

    {
        id: 'cse', num: 6, cat: 'scalar', name: 'Common Subexpr. Elimination', icon: '♻️', color: '#f59e0b',
        desc: 'Compute repeated subexpressions only once and reuse the result.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `int main() {\n    int a = 10, b = 2;\n    int x = a + b;\n    int y = (a + b) + 5;\n    return x + y;\n}`,
        exJava: `public class Main {\n  public static void main(String[] args) {\n    int a=10,b=2;\n    int x=a+b;\n    int y=(a+b)+5;\n    System.out.println(x+y);\n  }\n}`
    },

    {
        id: 'unreachable-code', num: 7, cat: 'scalar', name: 'Unreachable Code Elimination', icon: '🚫', color: '#ef4444',
        desc: 'Remove statements that can never be executed (e.g. code after an unconditional return).',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `int main() {\n    return 42;\n    int x = 100;  // unreachable\n    return x;\n}`,
        exJava: `public class Main {\n  public static int foo() {\n    return 42;\n    // unreachable below\n  }\n  public static void main(String[] args) {\n    System.out.println(foo());\n  }\n}`
    },

    {
        id: 'dead-code', num: 8, cat: 'scalar', name: 'Dead Code Elimination', icon: '🗑️', color: '#f97316',
        desc: 'Remove assignments to temporaries whose values are never subsequently used.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `int main() {\n    int x = 25;\n    int y = 500; // never used\n    return x;\n}`,
        exJava: `public class Main {\n  public static void main(String[] args) {\n    int x = 25;\n    int y = 500; // dead\n    System.out.println(x);\n  }\n}`
    },

    // ── Procedural (2) ──
    {
        id: 'function-inlining', num: 9, cat: 'proc', name: 'Function Inlining', icon: '📌', color: '#a78bfa',
        desc: 'Replace a function call with the function body at the call site, eliminating call overhead.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Varies', g: false }],
        exC: `static int val() { return 100; }\nint main() {\n    return val();\n}`,
        exJava: `public class Main {\n  static int val() { return 100; }\n  public static void main(String[] args) {\n    System.out.println(val());\n  }\n}`
    },

    {
        id: 'function-cloning', num: 10, cat: 'proc', name: 'Function Cloning', icon: '🧬', color: '#34d399',
        desc: 'Create specialised copies of functions for known argument values, enabling further optimizations.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Varies', g: false }],
        exC: `int add(int a, int b) { return a + b; }\nint main() {\n    return add(5, 3);\n}`,
        exJava: `public class Main {\n  static int add(int a,int b){return a+b;}\n  public static void main(String[] args){\n    System.out.println(add(5,3));\n  }\n}`
    },

    // ── Loop (6) ──
    {
        id: 'licm', num: 11, cat: 'loop', name: 'Loop Invariant Code Motion', icon: '🚀', color: '#10b981',
        desc: 'Move computations that do not depend on the loop variable outside the loop body.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Neutral', g: false }],
        exC: `void loop(int x, int *a) {\n    for(int i=0;i<100;i++)\n        a[i] = x + (5*2);\n}`,
        exJava: `public class Main {\n  static void loop(int x,int[] a){\n    for(int i=0;i<100;i++)\n      a[i]=x+(5*2);\n  }\n  public static void main(String[] args){}\n}`
    },

    {
        id: 'induction-var', num: 12, cat: 'loop', name: 'Induction Variable Elimination', icon: '📐', color: '#0ea5e9',
        desc: 'Replace derived induction variables (e.g. j = i * stride) with additive updates.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `void f(int *a) {\n    for(int i=0;i<10;i++) {\n        int j = i * 4;\n        a[j] = i;\n    }\n}`,
        exJava: `public class Main {\n  static void f(int[] a){\n    for(int i=0;i<10;i++){\n      int j=i*4;\n      a[j]=i;\n    }\n  }\n  public static void main(String[] args){}\n}`
    },

    {
        id: 'strength-reduction-loops', num: 13, cat: 'loop', name: 'Strength Reduction in Loops', icon: '⚙️', color: '#fb923c',
        desc: 'Replace multiplications of the loop index with cumulative additions (i*k → t+=k each iteration).',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `void f(int *a) {\n    for(int i=0;i<8;i++)\n        a[i*4] = i;\n}`,
        exJava: `public class Main {\n  static void f(int[] a){\n    for(int i=0;i<8;i++)\n      a[i*4]=i;\n  }\n  public static void main(String[] args){}\n}`
    },

    {
        id: 'loop-unrolling', num: 14, cat: 'loop', name: 'Loop Unrolling', icon: '🔄', color: '#c084fc',
        desc: 'Replicate the loop body multiple times per iteration to reduce branch and counter overhead.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Varies', g: false }],
        exC: `void test(int *p) {\n    for(int i=0;i<4;i++)\n        p[i] = 10;\n}`,
        exJava: `public class Main {\n  static void test(int[] p){\n    for(int i=0;i<4;i++)\n      p[i]=10;\n  }\n  public static void main(String[] args){}\n}`
    },

    {
        id: 'loop-peeling', num: 15, cat: 'loop', name: 'Loop Peeling', icon: '🍊', color: '#fbbf24',
        desc: 'Execute the first (or last) loop iteration separately before the main loop, simplifying the loop body.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Neutral', g: false }],
        exC: `void f(int *a, int n) {\n    for(int i=0;i<n;i++)\n        a[i] = (i==0)?-1:a[i-1]+1;\n}`,
        exJava: `public class Main {\n  static void f(int[] a,int n){\n    for(int i=0;i<n;i++)\n      a[i]=(i==0)?-1:a[i-1]+1;\n  }\n  public static void main(String[] args){}\n}`
    },

    {
        id: 'loop-fusion', num: 16, cat: 'loop', name: 'Loop Fusion', icon: '🔀', color: '#38bdf8',
        desc: 'Merge two adjacent loops with identical iteration ranges into a single loop, reducing overhead.',
        tags: [{ l: '⏱ Faster', g: true }, { l: '📦 Smaller', g: true }],
        exC: `void f(int *a, int *b) {\n    for(int i=0;i<8;i++) a[i]=i;\n    for(int i=0;i<8;i++) b[i]=i*2;\n}`,
        exJava: `public class Main {\n  static void f(int[] a,int[] b){\n    for(int i=0;i<8;i++) a[i]=i;\n    for(int i=0;i<8;i++) b[i]=i*2;\n  }\n  public static void main(String[] args){}\n}`
    },
];

const SCALAR = TECHNIQUES.filter(t => t.cat === 'scalar');
const PROC = TECHNIQUES.filter(t => t.cat === 'proc');
const LOOP = TECHNIQUES.filter(t => t.cat === 'loop');

const OPT_LEVELS = ['O0', 'O1', 'O2', 'O3', 'Os'];
const LEVEL_NAMES = { O0: 'None', O1: 'Basic', O2: 'Standard', O3: 'Aggressive', Os: 'Size' };

// ── STATE ──────────────────────────────────────────────
let lang = 'c';
let selectedTech = null;
let compiledData = null;
let currentLevel = 'O0';

// ── DOM REFS ──────────────────────────────────────────
const $ = id => document.getElementById(id);
const codeEditor = $('codeEditor');
const lineNumbers = $('lineNumbers');
const editorInfo = $('editorInfo');
const loadExBtn = $('loadExBtn');
const clearBtn = $('clearBtn');
const runBtn = $('runBtn');
const pipelineSection = $('pipelineSection');
const pipelineLoading = $('pipelineLoading');
const pipelineError = $('pipelineError');

// ── INIT ──────────────────────────────────────────────
function init() {
    renderGrid($('scalarGrid'), SCALAR);
    renderGrid($('procGrid'), PROC);
    renderGrid($('loopGrid'), LOOP);
    updateLineNumbers();
    bindEditorEvents();
    bindTabEvents();
    loadExBtn.onclick = loadExample;
    clearBtn.onclick = clearEditor;
    runBtn.onclick = runPipeline;
}

// ── TECHNIQUE GRID ────────────────────────────────────
function renderGrid(container, list) {
    list.forEach(t => {
        const card = document.createElement('div');
        card.className = 'technique-card';
        card.dataset.id = t.id;
        card.innerHTML = `
      <div class="tech-num-badge">${t.num}</div>
      <div><div class="tech-name">${t.name}</div><div class="tech-num">#${t.num}</div></div>`;
        card.onclick = () => selectTech(t);
        container.appendChild(card);
    });
}

function selectTech(t) {
    selectedTech = t;
    document.querySelectorAll('.technique-card').forEach(c => c.classList.remove('selected'));
    document.querySelector(`.technique-card[data-id="${t.id}"]`).classList.add('selected');
    // Banner
    const b = $('techBanner');
    $('bNum').textContent = t.num;
    $('bTitle').textContent = t.name; $('bDesc').textContent = t.desc;
    $('bTags').innerHTML = t.tags.map(tg => `<span class="banner-tag">${tg.l}</span>`).join('');
    b.style.display = 'flex';
    // Auto-load example
    if (!codeEditor.value.trim()) loadExample();
}

function loadExample() {
    if (!selectedTech) { flashRun('Select a technique first!'); return; }
    codeEditor.value = lang === 'java' ? selectedTech.exJava : selectedTech.exC;
    updateLineNumbers(); updateEditorInfo();
}

function clearEditor() {
    codeEditor.value = ''; updateLineNumbers(); updateEditorInfo();
    pipelineSection.style.display = 'none';
    pipelineError.style.display = 'none';
}

// ── LANGUAGE TOGGLE ───────────────────────────────────
window.setLang = function (l) {
    lang = l;
    $('langC').classList.toggle('active', l === 'c');
    $('langJava').classList.toggle('active', l === 'java');
    $('editorLangLabel').textContent = l === 'java' ? 'Java Source Code' : 'C Source Code';
    $('step6label').textContent = l === 'java' ? 'JVM Bytecode' : 'Assembly (O0–Os)';
    $('ps6tabs').style.display = l === 'java' ? 'none' : 'flex';
    $('ps6code').style.display = l === 'java' ? 'none' : 'block';
    $('ps6java').style.display = l === 'java' ? 'block' : 'none';
    $('ps6title').textContent = l === 'java' ? 'JVM Bytecode (javap -c)' : 'Assembly Output (GCC)';
    if (selectedTech) { codeEditor.value = l === 'java' ? selectedTech.exJava : selectedTech.exC; updateLineNumbers(); updateEditorInfo(); }
};

// ── RUN PIPELINE ──────────────────────────────────────
async function runPipeline() {
    const code = codeEditor.value.trim();
    if (!code) { flashRun('Write some code first!'); return; }
    if (!selectedTech) { flashRun('Select a technique!'); return; }

    runBtn.disabled = true;
    runBtn.innerHTML = `<div class="spinner" style="width:13px;height:13px;border-width:2px"></div> Compiling…`;
    pipelineSection.style.display = 'none';
    pipelineError.style.display = 'none';
    pipelineLoading.style.display = 'flex';

    try {
        const resp = await fetch('/api/pipeline', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, language: lang, technique: selectedTech.id })
        });
        const data = await resp.json();
        if (data.error) throw new Error(data.error);
        compiledData = data;
        renderPipeline(data, code);
    } catch (err) {
        pipelineError.style.display = 'block';
        $('errText').textContent = err.message;
    }

    pipelineLoading.style.display = 'none';
    runBtn.disabled = false;
    runBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"/></svg> Run Mini Compiler`;
}

// ── RENDER PIPELINE ───────────────────────────────────
function renderPipeline(data, sourceCode) {
    // Step 1 – Source
    $('ps1code').innerHTML = escHtml(sourceCode);
    $('ps1lang').textContent = lang === 'java' ? 'Java' : 'C';

    // Step 2 – Tokens
    const tokens = data.tokens || [];
    $('ps2count').textContent = `${tokens.length} tokens`;
    const tg = $('tokenGrid'); tg.innerHTML = '';
    tokens.forEach(tok => {
        const chip = document.createElement('span');
        chip.className = `token-chip tc-${tok.type}`;
        chip.title = tok.type;
        chip.textContent = tok.value;
        tg.appendChild(chip);
    });

    // Step 3 – TAC
    const tac = data.tac || [];
    $('ps3count').textContent = `${tac.length} instructions`;
    $('ps3code').innerHTML = tac.map(l => highlightTAC(l)).join('\n');

    // Step 4 – Optimization Diff
    $('ps4tech').textContent = selectedTech?.name || '';
    $('ps4desc').textContent = data.optimization?.description || '';
    const changed = new Set(data.optimization?.changed || []);
    const optTac = data.optimizedTac || tac;
    const diffEl = $('ps4diff'); diffEl.innerHTML = '';
    tac.forEach((line, i) => {
        const wasChanged = changed.has(i);
        if (wasChanged) {
            const before = document.createElement('div');
            before.className = 'diff-line removed';
            before.innerHTML = `- ${escHtml(line)}`;
            const after = document.createElement('div');
            after.className = 'diff-line added';
            after.innerHTML = `+ ${escHtml(optTac[i] || '')}`;
            diffEl.appendChild(before); diffEl.appendChild(after);
        } else {
            const same = document.createElement('div');
            same.className = 'diff-line unchanged';
            same.innerHTML = `  ${escHtml(line)}`;
            diffEl.appendChild(same);
        }
    });

    // Step 5 – Optimized TAC
    const oLines = optTac.length;
    $('ps5count').textContent = `${oLines} instructions`;
    $('ps5code').innerHTML = optTac.map((l, i) => {
        const isNew = changed.has(i);
        return isNew
            ? `<span style="background:#f0fdf4;border-left:2px solid #bbf7d0;display:block;padding-left:4px">${highlightTAC(l)}</span>`
            : highlightTAC(l);
    }).join('\n');

    // Step 6 – Target  (use server-confirmed language from data.language)
    const isJavaPipeline = data.language === 'java';
    if (isJavaPipeline) {
        const jr = data.target?.java;
        $('ps6java').textContent = jr?.bytecode || (jr?.error ? `Compile error:\n${jr.error}` : '(no bytecode generated)');
        $('ps6code').style.display = 'none';
        $('ps6java').style.display = 'block';
        $('ps6tabs').style.display = 'none';
        $('ps6title').textContent = 'JVM Bytecode  (javap -c)';
    } else {
        $('ps6code').style.display = 'block';
        $('ps6java').style.display = 'none';
        $('ps6tabs').style.display = 'flex';
        $('ps6title').textContent = 'Assembly Output  (GCC)';
        renderAsmLevel(data.target, 'O0');
    }

    pipelineSection.style.display = 'block';
    // Smooth scroll to pipeline
    setTimeout(() => pipelineSection.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
}

function renderAsmLevel(target, level) {
    currentLevel = level;
    const r = target?.[level];
    const code = r?.asm || (r?.error ? `; Error:\n; ${r.error}` : '; (empty)');
    $('ps6code').innerHTML = highlightAsm(code);
    $('ps6level').textContent = `-${level}`;
    const lines = code.split('\n').filter(l => l.trim()).length;
    $('ps6lines').textContent = `${lines} lines`;
    const base = target?.O0?.asm?.split('\n').filter(l => l.trim()).length || 0;
    const red = base > 0 && level !== 'O0' ? Math.round((1 - lines / base) * 100) : 0;
    const redEl = $('ps6reduction');
    if (red > 0) { redEl.textContent = `↓ ${red}% from -O0`; redEl.style.display = 'block'; }
    else redEl.style.display = 'none';
}

// Opt-level tab clicks
function bindTabEvents() {
    document.querySelectorAll('.opt-tab').forEach(tab => {
        tab.onclick = () => {
            document.querySelectorAll('.opt-tab').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            if (compiledData) renderAsmLevel(compiledData.target, tab.dataset.level);
        };
    });
    $('copyAsmBtn').onclick = () => {
        const text = compiledData?.target?.[currentLevel]?.asm || '';
        navigator.clipboard.writeText(text).then(() => {
            const orig = $('copyAsmBtn').innerHTML;
            $('copyAsmBtn').innerHTML = '✓ Copied!';
            setTimeout(() => { $('copyAsmBtn').innerHTML = orig; }, 1500);
        });
    };
}

// ── SYNTAX HIGHLIGHTERS ───────────────────────────────
function highlightTAC(line) {
    if (!line) return '';
    const e = escHtml(line);
    if (/^(ENTER|EXIT)\s/.test(line)) return `<span class="tac-enter">${e}</span>`;
    if (/^L\d+:/.test(line.trim())) return `<span class="tac-label">${e}</span>`;
    if (/^\s*;\s*\[DEAD\]/.test(line)) return `<span class="tac-dead">${e}</span>`;
    if (/^\s*;\s*\[REMOVED/.test(line)) return `<span class="tac-dead">${e}</span>`;
    // Keywords
    return e
        .replace(/\b(RETURN|GOTO|CALL|PARAM|IF\s+NOT|IF|NOT)\b/g, '<span class="tac-kw">$&</span>')
        .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tac-num">$&</span>')
        .replace(/(;.*)$/, '<span class="tac-comment">$1</span>');
}

function highlightAsm(asm) {
    return asm.split('\n').map(line => {
        if (!line.trim()) return '';
        if (/^[A-Za-z_.][A-Za-z0-9_.@$]*:/.test(line)) return `<span class="asm-label">${escHtml(line)}</span>`;
        if (line.trim().startsWith(';')) return `<span class="asm-comment">${escHtml(line)}</span>`;
        const m = line.match(/^(\s*)(\S+)(.*)/s);
        if (m) {
            const rest = escHtml(m[3])
                .replace(/\b(rax|rbx|rcx|rdx|rsi|rdi|rsp|rbp|r8d?|r9d?|r1[0-5]d?|eax|ebx|ecx|edx|esi|edi|esp|ebp|xmm\d+|ymm\d+)\b/g, '<span class="asm-reg">$1</span>')
                .replace(/\b(0x[0-9a-fA-F]+|\d+)\b/g, '<span class="asm-imm">$1</span>')
                .replace(/(;.*)$/, '<span class="asm-comment">$1</span>');
            return `${escHtml(m[1])}<span class="asm-instr">${escHtml(m[2])}</span>${rest}`;
        }
        return escHtml(line);
    }).join('\n');
}

function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── EDITOR HELPERS ────────────────────────────────────
function updateLineNumbers() {
    const n = codeEditor.value.split('\n').length;
    lineNumbers.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
}
function updateEditorInfo() {
    const lines = codeEditor.value.split('\n').length;
    editorInfo.textContent = `${lines} lines · ${codeEditor.value.length} chars`;
}
function bindEditorEvents() {
    codeEditor.addEventListener('input', () => { updateLineNumbers(); updateEditorInfo(); });
    codeEditor.addEventListener('scroll', () => { lineNumbers.style.marginTop = `-${codeEditor.scrollTop}px`; });
    codeEditor.addEventListener('keydown', e => {
        if (e.key === 'Tab') {
            e.preventDefault();
            const s = codeEditor.selectionStart, end = codeEditor.selectionEnd;
            codeEditor.value = codeEditor.value.slice(0, s) + '    ' + codeEditor.value.slice(end);
            codeEditor.selectionStart = codeEditor.selectionEnd = s + 4;
            updateLineNumbers();
        }
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') runPipeline();
    });
}
function flashRun(msg) {
    const orig = runBtn.innerHTML;
    runBtn.innerHTML = msg;
    setTimeout(() => { runBtn.innerHTML = orig; }, 1800);
}

init();
