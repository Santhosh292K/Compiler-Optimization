/* ═══════════════════════════════════════════════════════
   chain.js  –  Full 16-Optimization Chain Page
═══════════════════════════════════════════════════════ */

let chainLang = 'c';
let chainData = null;
let chainCurrentLevel = 'O0';

const $c = id => document.getElementById(id);
const chainEditor = $c('chainEditor');
const chainLineNums = $c('chainLineNums');
const chainEditorInfo = $c('chainEditorInfo');
const runChainBtn = $c('runChainBtn');
const chainLoading = $c('chainLoading');
const chainError = $c('chainError');
const chainResults = $c('chainResults');
const chainSteps = $c('chainSteps');
const chainProgress = $c('chainProgress');

// ── Default code ─────────────────────────────────────
const DEFAULT_C = `int main() {
    int a = 100;
    int b = a + 0;
    int c = b * 1;
    int d = c * 4;
    int unused = 999;
    return d;
}`;
const DEFAULT_JAVA = `public class Main {
  public static void main(String[] args) {
    int a = 100;
    int b = a + 0;
    int c = b * 1;
    int d = c * 4;
    int unused = 999;
    System.out.println(d);
  }
}`;

chainEditor.value = DEFAULT_C;
updateChainLineNums();
updateChainEditorInfo();

// ── Language toggle ───────────────────────────────────
window.chainSetLang = function (l) {
    chainLang = l;
    $c('cLangC').classList.toggle('active', l === 'c');
    $c('cLangJava').classList.toggle('active', l === 'java');
    $c('chainLangLabel').textContent = l === 'java' ? 'Java Source Code' : 'C Source Code';
    chainEditor.value = l === 'java' ? DEFAULT_JAVA : DEFAULT_C;
    updateChainLineNums(); updateChainEditorInfo();
};

// ── Editor events ─────────────────────────────────────
chainEditor.addEventListener('input', () => { updateChainLineNums(); updateChainEditorInfo(); });
chainEditor.addEventListener('scroll', () => { chainLineNums.style.marginTop = `-${chainEditor.scrollTop}px`; });
chainEditor.addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); const s = chainEditor.selectionStart; chainEditor.value = chainEditor.value.slice(0, s) + '    ' + chainEditor.value.slice(chainEditor.selectionEnd); chainEditor.selectionStart = chainEditor.selectionEnd = s + 4; updateChainLineNums(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') runChain();
});
$c('chainClearBtn').onclick = () => { chainEditor.value = ''; updateChainLineNums(); updateChainEditorInfo(); };

function updateChainLineNums() {
    const n = chainEditor.value.split('\n').length;
    chainLineNums.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
}
function updateChainEditorInfo() {
    chainEditorInfo.textContent = `${chainEditor.value.split('\n').length} lines · ${chainEditor.value.length} chars`;
}

// ── RUN CHAIN ─────────────────────────────────────────
runChainBtn.onclick = runChain;

async function runChain() {
    const code = chainEditor.value.trim();
    if (!code) { flash('Write code first!'); return; }

    // Reset UI
    runChainBtn.disabled = true;
    runChainBtn.innerHTML = `<div class="spinner" style="width:13px;height:13px;border-width:2px"></div> Running…`;
    chainResults.style.display = 'none';
    chainError.style.display = 'none';
    chainLoading.style.display = 'flex';
    chainProgress.style.display = 'block';
    setProgress(5, 'Generating TAC…');

    try {
        setProgress(15, 'Sending to server…');
        const resp = await fetch('/api/full-pipeline', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, language: chainLang })
        });
        setProgress(60, 'Running 16 optimizers…');
        const data = await resp.json();
        if (data.error) throw new Error(data.error);
        chainData = data;
        setProgress(90, 'Rendering results…');
        renderChain(data, code);
        setProgress(100, 'Done!');
        setTimeout(() => { chainProgress.style.display = 'none'; }, 800);
    } catch (err) {
        chainError.style.display = 'block';
        $c('chainErrText').textContent = err.message;
        chainProgress.style.display = 'none';
    }

    chainLoading.style.display = 'none';
    runChainBtn.disabled = false;
    runChainBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"/></svg> Run All 16 Passes`;
}

function setProgress(pct, label) {
    $c('chainProgressFill').style.width = pct + '%';
    $c('chainProgressLabel').textContent = label;
}

// ── RENDER CHAIN ──────────────────────────────────────
function renderChain(data, sourceCode) {
    const steps = data.steps || [];
    const changedCount = steps.filter(s => s.hadChanges).length;
    const unchangedCount = steps.filter(s => !s.hadChanges).length;
    const initLines = data.initialTac?.length || 0;
    const finalLines = data.finalTac?.length || 0;

    // Quick stats (sidebar)
    $c('qs-changed').textContent = `${changedCount} / 16`;
    $c('qs-unchanged').textContent = `${unchangedCount} / 16`;
    $c('qs-before').textContent = `${initLines}`;
    $c('qs-after').textContent = `${finalLines}`;
    $c('quickStat').style.display = 'block';

    // Summary cards
    const linesReduced = Math.max(0, initLines - finalLines);
    const pct = initLines > 0 ? Math.round(linesReduced / initLines * 100) : 0;
    $c('chainSummary').innerHTML = `
    <div class="sum-card"><div class="sum-num">${changedCount}</div><div class="sum-lbl">Passes Applied</div></div>
    <div class="sum-card"><div class="sum-num">${unchangedCount}</div><div class="sum-lbl">No Change</div></div>
    <div class="sum-card"><div class="sum-num">${linesReduced}</div><div class="sum-lbl">TAC Lines Removed</div></div>
    <div class="sum-card"><div class="sum-num">${pct}%</div><div class="sum-lbl">TAC Reduction</div></div>`;

    // Step cards
    const showUnchanged = $c('showUnchanged').checked;
    const autoExpand = $c('autoExpand').checked;
    chainSteps.innerHTML = '';


    steps.forEach((step, idx) => {
        const cls = step.hadChanges ? 'has-changes' : 'no-changes';
        const statusTxt = step.hadChanges ? `✓ ${step.changed.length} line${step.changed.length !== 1 ? 's' : ''} changed` : 'No optimization applied';

        if (!showUnchanged && !step.hadChanges) {
            // Connector only
            chainSteps.innerHTML += `<div class="chain-connector"><span class="conn-arrow">↓</span><span class="conn-label" style="opacity:.4">#${step.num} ${step.name} – skipped</span></div>`;
            return;
        }

        // Connector between steps
        if (idx > 0) {
            chainSteps.innerHTML += `<div class="chain-connector"><span class="conn-arrow">↓</span><span class="conn-label">TAC → step ${step.num}</span></div>`;
        }

        const card = document.createElement('div');
        card.className = `chain-step ${cls}`;
        card.dataset.idx = idx;
        if (autoExpand && step.hadChanges) card.classList.add('open');

        card.innerHTML = `
      <div class="cs-header" onclick="toggleStep(this.parentElement)">
        <div class="cs-num">${step.num}</div>
        <div class="cs-name">${step.name}</div>
        <div class="cs-status">${statusTxt}</div>
        <div class="cs-chevron">▼</div>
      </div>
      <div class="cs-body">
        <div class="cs-desc">${escHtml2(step.description)}</div>
        <div class="cs-diff">${renderStepDiff(step)}</div>
      </div>`;

        chainSteps.appendChild(card);
    });

    // Final TAC
    const finalTac = data.finalTac || [];
    $c('finalTacCount').textContent = `${finalTac.length} instructions`;
    $c('finalTacCode').innerHTML = finalTac.map(l => highlightTAC2(l)).join('\n');

    // Final assembly / bytecode — use server-confirmed language
    const isJava = data.language === 'java';
    const showFinal = $c('showFinalAsm').checked;
    if (showFinal) {
        $c('finalAsmWrap').style.display = 'block';
        if (isJava) {
            $c('finalAsmTitle').textContent = 'JVM Bytecode  (javap -c)';
            $c('finalTabs').style.display = 'none';
            $c('finalAsmCode').style.display = 'none';
            $c('finalJvmCode').style.display = 'block';
            const jr = data.target?.java;
            $c('finalJvmCode').textContent =
                jr?.bytecode ||
                (jr?.error ? 'Compile error:\n' + jr.error : '(no bytecode generated)');
        } else {
            $c('finalAsmTitle').textContent = 'Assembly Output  (GCC)';
            $c('finalTabs').style.display = 'flex';
            $c('finalAsmCode').style.display = 'block';
            $c('finalJvmCode').style.display = 'none';
            renderFinalAsm(data.target, 'O0');
        }
    } else {
        $c('finalAsmWrap').style.display = 'none';
    }

    chainResults.style.display = 'block';
    setTimeout(() => chainResults.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
}

function renderStepDiff(step) {
    if (!step.hadChanges) {
        return `<div class="no-opt-msg">No optimization applied — the TAC had no patterns matching this technique.</div>`;
    }
    const changed = new Set(step.changed);
    const before = step.tacBefore;
    const after = step.tacAfter;
    let html = `<div class="diff-legend-sm">
    <span class="diff-dot-sm" style="background:#fecaca"></span>Before &ensp;
    <span class="diff-dot-sm" style="background:#bbf7d0"></span>After
  </div>`;
    // Show only lines that changed (+-2 context) to keep it compact
    const maxLines = Math.max(before.length, after.length);
    const shown = new Set();
    for (let i = 0; i < maxLines; i++) {
        if (changed.has(i)) { for (let j = Math.max(0, i - 1); j <= Math.min(maxLines - 1, i + 1); j++) shown.add(j); }
    }
    for (let i = 0; i < maxLines; i++) {
        if (!shown.has(i)) continue;
        if (changed.has(i)) {
            if (before[i] !== undefined) html += `<div class="diff-line removed">- ${escHtml2(before[i])}</div>`;
            if (after[i] !== undefined) html += `<div class="diff-line added">+ ${escHtml2(after[i])}</div>`;
        } else {
            const line = before[i] ?? after[i] ?? '';
            html += `<div class="diff-line unchanged">  ${escHtml2(line)}</div>`;
        }
    }
    return html;
}

// ── ACCORDION TOGGLE ──────────────────────────────────
window.toggleStep = function (card) {
    card.classList.toggle('open');
};

// ── FINAL ASM TABS ────────────────────────────────────
document.querySelectorAll('.final-tab').forEach(tab => {
    tab.onclick = () => {
        document.querySelectorAll('.final-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        if (chainData) renderFinalAsm(chainData.target, tab.dataset.level);
    };
});

function renderFinalAsm(target, level) {
    chainCurrentLevel = level;
    const r = target?.[level];
    const code = r?.asm || (r?.error ? `; Error:\n; ${r.error}` : '; (no output)');
    $c('finalAsmCode').innerHTML = highlightAsm2(code);
}

// ── HELPERS ───────────────────────────────────────────
function escHtml2(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlightTAC2(line) {
    if (!line && line !== '') return '';
    const e = escHtml2(line);
    if (/^(ENTER|EXIT)\s/.test(line)) return `<span class="tac-enter">${e}</span>`;
    if (/^L\d+:/.test(line.trim())) return `<span class="tac-label">${e}</span>`;
    if (/^\s*;\s*\[(DEAD|REMOVED|LICM)/.test(line)) return `<span class="tac-dead">${e}</span>`;
    return e
        .replace(/\b(RETURN|GOTO|CALL|PARAM|IF\s+NOT|IF|NOT)\b/g, '<span class="tac-kw">$&</span>')
        .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tac-num">$&</span>')
        .replace(/(;.*)$/, '<span class="tac-comment">$1</span>');
}

function highlightAsm2(asm) {
    return asm.split('\n').map(line => {
        if (!line.trim()) return '';
        if (/^[A-Za-z_.][A-Za-z0-9_.@$]*:/.test(line)) return `<span class="asm-label">${escHtml2(line)}</span>`;
        if (line.trim().startsWith(';')) return `<span class="asm-comment">${escHtml2(line)}</span>`;
        const m = line.match(/^(\s*)(\S+)(.*)/s);
        if (m) {
            const rest = escHtml2(m[3])
                .replace(/\b(rax|rbx|rcx|rdx|rsi|rdi|rsp|rbp|r8d?|r9d?|r1[0-5]d?|eax|ebx|ecx|edx|esi|edi|esp|ebp|xmm\d+|ymm\d+)\b/g, '<span class="asm-reg">$1</span>')
                .replace(/\b(0x[0-9a-fA-F]+|\d+)\b/g, '<span class="asm-imm">$1</span>')
                .replace(/(;.*)$/, '<span class="asm-comment">$1</span>');
            return `${escHtml2(m[1])}<span class="asm-instr">${escHtml2(m[2])}</span>${rest}`;
        }
        return escHtml2(line);
    }).join('\n');
}

function flash(msg) {
    const orig = runChainBtn.innerHTML;
    runChainBtn.innerHTML = msg;
    setTimeout(() => { runChainBtn.innerHTML = orig; }, 1800);
}
