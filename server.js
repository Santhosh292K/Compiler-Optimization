const express = require('express');
const cors = require('cors');
const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const app = express();
const PORT = 3000;
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ═══════════════════════════════════════════════════════════
//  TOKENIZER  (C and Java)
// ═══════════════════════════════════════════════════════════
function tokenize(code) {
  const tokens = [];
  let i = 0;
  const C_KEYWORDS = new Set([
    'int', 'void', 'float', 'double', 'char', 'long', 'short', 'unsigned', 'signed',
    'if', 'else', 'for', 'while', 'do', 'return', 'static', 'const', 'struct', 'typedef',
    'public', 'private', 'protected', 'class', 'new', 'import', 'package', 'boolean',
    'true', 'false', 'null', 'this', 'super', 'static', 'final', 'extends', 'implements'
  ]);
  while (i < code.length) {
    if (/\s/.test(code[i])) { i++; continue; }
    // Block comment
    if (code.startsWith('/*', i)) {
      let j = code.indexOf('*/', i + 2); if (j === -1) j = code.length - 2;
      tokens.push({ type: 'COMMENT', value: code.slice(i, j + 2) }); i = j + 2; continue;
    }
    // Line comment
    if (code.startsWith('//', i)) {
      let j = code.indexOf('\n', i); if (j === -1) j = code.length;
      tokens.push({ type: 'COMMENT', value: code.slice(i, j) }); i = j; continue;
    }
    // String
    if (code[i] === '"' || code[i] === "'") {
      const q = code[i]; let j = i + 1;
      while (j < code.length && code[j] !== q) { if (code[j] === '\\') j++; j++; }
      tokens.push({ type: 'STRING', value: code.slice(i, j + 1) }); i = j + 1; continue;
    }
    // Number
    if (/\d/.test(code[i]) || (code[i] === '.' && /\d/.test(code[i + 1] || ''))) {
      let j = i;
      while (j < code.length && /[\d.xXa-fA-FLl]/.test(code[j])) j++;
      tokens.push({ type: 'NUMBER', value: code.slice(i, j) }); i = j; continue;
    }
    // Identifier / keyword
    if (/[A-Za-z_$]/.test(code[i])) {
      let j = i;
      while (j < code.length && /[\w$]/.test(code[j])) j++;
      const w = code.slice(i, j);
      tokens.push({ type: C_KEYWORDS.has(w) ? 'KEYWORD' : 'IDENT', value: w }); i = j; continue;
    }
    // Multi-char operators
    const two = code.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '++', '--', '&&', '||', '+=', '-=', '*=', '/=', '%=', '<<', '>>', '->', '::'].includes(two)) {
      tokens.push({ type: 'OP', value: two }); i += 2; continue;
    }
    // Single char
    if ('+-*/%=<>!&|^~'.includes(code[i])) tokens.push({ type: 'OP', value: code[i] });
    else if ('{}()[],;.?:#@'.includes(code[i])) tokens.push({ type: 'PUNCT', value: code[i] });
    else tokens.push({ type: 'OTHER', value: code[i] });
    i++;
  }
  return tokens.filter(t => t.type !== 'COMMENT');
}

// ═══════════════════════════════════════════════════════════
//  THREE ADDRESS CODE GENERATOR
// ═══════════════════════════════════════════════════════════
function generateTAC(code) {
  // Strip preprocessor, comments, imports
  let src = code
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^#[^\n]*/gm, '')
    .replace(/^\s*import\s+[^\n]*/gm, '')
    .replace(/^\s*package\s+[^\n]*/gm, '');

  const allTok = tokenize(src);
  const tac = [];
  let tempN = 0, labelN = 0;
  const newTemp = () => `t${++tempN}`;
  const newLabel = () => `L${++labelN}`;

  const ctx = {
    tok: allTok, pos: 0,
    peek(d = 0) { return this.tok[this.pos + d]; },
    consume() { return this.tok[this.pos++]; },
    expect(v) { if (this.tok[this.pos]?.value === v) { this.pos++; return true; } return false; },
    peekVal(v) { return this.tok[this.pos]?.value === v; },
    peekType(t) { return this.tok[this.pos]?.type === t; },
    tac, newTemp, newLabel
  };

  parseToplevel(ctx);
  return tac.length ? tac : ['  ; (no statements detected)'];
}

const TYPE_KW = new Set(['int', 'void', 'float', 'double', 'char', 'long', 'short', 'unsigned', 'boolean', 'String']);

function parseToplevel(ctx) {
  while (ctx.pos < ctx.tok.length) {
    const t = ctx.peek();
    if (!t) break;
    // class declaration
    if (t.value === 'class') {
      ctx.consume();
      const name = ctx.peek()?.type === 'IDENT' ? ctx.consume().value : 'Class';
      // skip until opening brace
      while (ctx.pos < ctx.tok.length && ctx.peek().value !== '{') ctx.consume();
      if (ctx.peekVal('{')) { ctx.consume(); parseToplevel(ctx); }
      continue;
    }
    // closing brace of class/block
    if (t.value === '}') { ctx.consume(); return; }
    // function/method definition: detect by TYPE IDENT ( 
    if ((TYPE_KW.has(t.value) || t.type === 'KEYWORD' || t.type === 'IDENT') &&
      ctx.peek(1)?.type === 'IDENT' && ctx.peek(2)?.value === '(') {
      const retType = ctx.consume().value;
      const fname = ctx.consume().value;
      // consume params
      let depth = 0;
      const params = [];
      ctx.consume(); // '('
      while (ctx.pos < ctx.tok.length && !(ctx.peekVal(')') && depth === 0)) {
        const p = ctx.consume();
        if (p.value === '(') depth++;
        if (p.value === ')') depth--;
        if (p.type === 'IDENT' && ctx.peek()?.value !== ',' && ctx.peek()?.value !== ')') params.push(p.value);
      }
      ctx.expect(')');
      // might have 'throws ...' or no body
      while (ctx.pos < ctx.tok.length && !ctx.peekVal('{') && !ctx.peekVal(';')) ctx.consume();
      if (ctx.peekVal('{')) {
        ctx.consume();
        ctx.tac.push(`ENTER ${fname}`);
        if (params.length) ctx.tac.push(`  PARAM ${params.join(', ')}`);
        parseBlock(ctx);
        ctx.tac.push(`EXIT ${fname}`);
      } else {
        ctx.expect(';');
      }
      continue;
    }
    // skip visibility modifiers and annotations
    if (['public', 'private', 'protected', 'static', 'final', '@'].includes(t.value) || t.type === 'OTHER') {
      ctx.consume(); continue;
    }
    ctx.consume();
  }
}

function parseBlock(ctx) {
  while (ctx.pos < ctx.tok.length) {
    if (ctx.peekVal('}')) { ctx.consume(); return; }
    parseStatement(ctx);
  }
}

function parseStatement(ctx) {
  const t = ctx.peek();
  if (!t) return;

  // Skip modifiers
  if (['public', 'private', 'protected', 'static', 'final', 'synchronized', '@'].includes(t.value)) {
    ctx.consume(); return;
  }
  // Closing brace — end of block
  if (t.value === '}') return;

  // return statement
  if (t.value === 'return') {
    ctx.consume();
    if (!ctx.peekVal(';')) {
      const res = parseExpr(ctx);
      ctx.tac.push(`  RETURN ${res}`);
    } else {
      ctx.tac.push(`  RETURN`);
    }
    ctx.expect(';'); return;
  }

  // for loop
  if (t.value === 'for') {
    ctx.consume(); ctx.expect('(');
    // init
    if (!ctx.peekVal(';')) parseStatement(ctx); else ctx.consume();
    const condLabel = ctx.newLabel();
    const bodyLabel = ctx.newLabel();
    const afterLabel = ctx.newLabel();
    ctx.tac.push(`${condLabel}:`);
    // cond
    if (!ctx.peekVal(';')) {
      const cond = parseExpr(ctx);
      ctx.tac.push(`  IF NOT ${cond} GOTO ${afterLabel}`);
    }
    ctx.expect(';');
    // incr (defer)
    const incrToks = [];
    let d = 0;
    while (ctx.pos < ctx.tok.length && !(ctx.peekVal(')') && d === 0)) {
      const tk = ctx.consume();
      if (tk.value === '(') d++; if (tk.value === ')') d--;
      incrToks.push(tk);
    }
    ctx.expect(')');
    ctx.tac.push(`${bodyLabel}:`);
    if (ctx.peekVal('{')) { ctx.consume(); parseBlock(ctx); } else parseStatement(ctx);
    // emit incr
    emitIncrTokens(ctx, incrToks);
    ctx.tac.push(`  GOTO ${condLabel}`);
    ctx.tac.push(`${afterLabel}:`);
    return;
  }

  // while loop
  if (t.value === 'while') {
    ctx.consume(); ctx.expect('(');
    const condLabel = ctx.newLabel(); const afterLabel = ctx.newLabel();
    ctx.tac.push(`${condLabel}:`);
    const cond = parseExpr(ctx);
    ctx.expect(')');
    ctx.tac.push(`  IF NOT ${cond} GOTO ${afterLabel}`);
    if (ctx.peekVal('{')) { ctx.consume(); parseBlock(ctx); } else parseStatement(ctx);
    ctx.tac.push(`  GOTO ${condLabel}`);
    ctx.tac.push(`${afterLabel}:`);
    return;
  }

  // if statement
  if (t.value === 'if') {
    ctx.consume(); ctx.expect('(');
    const cond = parseExpr(ctx);
    ctx.expect(')');
    const elseL = ctx.newLabel(); const endL = ctx.newLabel();
    ctx.tac.push(`  IF NOT ${cond} GOTO ${elseL}`);
    if (ctx.peekVal('{')) { ctx.consume(); parseBlock(ctx); } else parseStatement(ctx);
    ctx.tac.push(`  GOTO ${endL}`);
    ctx.tac.push(`${elseL}:`);
    if (ctx.peekVal('else')) {
      ctx.consume();
      if (ctx.peekVal('{')) { ctx.consume(); parseBlock(ctx); } else parseStatement(ctx);
    }
    ctx.tac.push(`${endL}:`);
    return;
  }

  // variable declaration: TYPE name [= expr] ;
  if (TYPE_KW.has(t.value) || (t.type === 'KEYWORD' && ['int', 'float', 'double', 'char', 'boolean'].includes(t.value))) {
    ctx.consume(); // type
    // handle arrays/generics
    while (ctx.peekVal('[') || ctx.peekVal('<')) {
      if (ctx.peekVal('[')) { ctx.consume(); ctx.consume(); } // []
      else { let d = 1; ctx.consume(); while (d > 0) { const v = ctx.consume().value; if (v === '<') d++; if (v === '>') d--; } }
    }
    if (!ctx.peekType('IDENT')) { skipToSemicolon(ctx); return; }
    const varName = ctx.consume().value;
    // handle array decl
    while (ctx.peekVal('[')) { ctx.consume(); ctx.consume(); }
    if (ctx.peekVal('=')) {
      ctx.consume();
      // new array?
      if (ctx.peekVal('new')) { ctx.consume(); skipToSemicolon(ctx); ctx.tac.push(`  ${varName} = new [...]`); return; }
      const res = parseExpr(ctx);
      ctx.tac.push(`  ${varName} = ${res}`);
    } else {
      ctx.tac.push(`  ${varName} = (default)`);
    }
    // multiple declarations
    while (ctx.peekVal(',')) {
      ctx.consume();
      const v2 = ctx.peek()?.type === 'IDENT' ? ctx.consume().value : '_';
      if (ctx.peekVal('=')) { ctx.consume(); const r2 = parseExpr(ctx); ctx.tac.push(`  ${v2} = ${r2}`); }
      else ctx.tac.push(`  ${v2} = (default)`);
    }
    ctx.expect(';'); return;
  }

  // assignment or function call
  if (t.type === 'IDENT') {
    const res = parseExpr(ctx);
    if (!ctx.peekVal(';')) { /* expression statement may not end with ; */ }
    ctx.expect(';');
    // If it's not already a temp assignment emitted by parseExpr, emit it as side-effect
    return;
  }

  // skip unknown
  skipToSemicolon(ctx);
}

function skipToSemicolon(ctx) {
  let d = 0;
  while (ctx.pos < ctx.tok.length) {
    const v = ctx.tok[ctx.pos].value;
    if (v === '{') d++;
    if (v === '}') { if (d === 0) return; d--; }
    if (v === ';' && d === 0) { ctx.pos++; return; }
    ctx.pos++;
  }
}

function emitIncrTokens(ctx, toks) {
  if (toks.length === 0) return;
  // Detect i++, i--, i += k
  const s = toks.map(t => t.value).join('');
  const inc = s.match(/^(\w+)\+\+$/); const dec = s.match(/^(\w+)--$/);
  const addEq = s.match(/^(\w+)\+=(.+)$/); const subEq = s.match(/^(\w+)-=(.+)$/);
  if (inc) ctx.tac.push(`  ${inc[1]} = ${inc[1]} + 1`);
  else if (dec) ctx.tac.push(`  ${dec[1]} = ${dec[1]} - 1`);
  else if (addEq) ctx.tac.push(`  ${addEq[1]} = ${addEq[1]} + ${addEq[2]}`);
  else if (subEq) ctx.tac.push(`  ${subEq[1]} = ${subEq[1]} - ${subEq[2]}`);
  else ctx.tac.push(`  ${s}`);
}

// Expression parser — returns identifier/temp holding the result
function parseExpr(ctx) {
  return parseAssign(ctx);
}

function parseAssign(ctx) {
  const left = parseOr(ctx);
  const op = ctx.peek();
  if (op && ['=', '+=', '-=', '*=', '/=', '%='].includes(op.value)) {
    ctx.consume();
    const right = parseAssign(ctx);
    if (op.value === '=') {
      ctx.tac.push(`  ${left} = ${right}`);
    } else {
      const baseOp = op.value[0];
      const tmp = ctx.newTemp();
      ctx.tac.push(`  ${tmp} = ${left} ${baseOp} ${right}`);
      ctx.tac.push(`  ${left} = ${tmp}`);
    }
    return left;
  }
  return left;
}

function parseBinary(ctx, ops, next) {
  let left = next(ctx);
  while (ctx.pos < ctx.tok.length && ops.includes(ctx.peek()?.value)) {
    const op = ctx.consume().value;
    const right = next(ctx);
    const tmp = ctx.newTemp();
    ctx.tac.push(`  ${tmp} = ${left} ${op} ${right}`);
    left = tmp;
  }
  return left;
}

const parseOr = (ctx) => parseBinary(ctx, ['||'], parseAnd);
const parseAnd = (ctx) => parseBinary(ctx, ['&&'], parseEq);
const parseEq = (ctx) => parseBinary(ctx, ['==', '!='], parseRel);
const parseRel = (ctx) => parseBinary(ctx, ['<', '>', '<=', '>='], parseAdd);
const parseAdd = (ctx) => parseBinary(ctx, ['+', '-'], parseMul);
const parseMul = (ctx) => parseBinary(ctx, ['*', '/', '%'], parseUnary);

function parseUnary(ctx) {
  if (ctx.peekVal('-') || ctx.peekVal('!') || ctx.peekVal('~')) {
    const op = ctx.consume().value;
    const val = parsePostfix(ctx);
    const tmp = ctx.newTemp();
    ctx.tac.push(`  ${tmp} = ${op}${val}`);
    return tmp;
  }
  if (ctx.peekVal('++') || ctx.peekVal('--')) {
    const op = ctx.consume().value;
    const val = parsePostfix(ctx);
    ctx.tac.push(`  ${val} = ${val} ${op[0]} 1`);
    return val;
  }
  return parsePostfix(ctx);
}

function parsePostfix(ctx) {
  let left = parsePrimary(ctx);
  while (true) {
    if (ctx.peekVal('++')) { ctx.consume(); ctx.tac.push(`  ${left} = ${left} + 1`); break; }
    if (ctx.peekVal('--')) { ctx.consume(); ctx.tac.push(`  ${left} = ${left} - 1`); break; }
    if (ctx.peekVal('[')) {
      ctx.consume();
      const idx = parseExpr(ctx);
      ctx.expect(']');
      const tmp = ctx.newTemp();
      ctx.tac.push(`  ${tmp} = ${left}[${idx}]`);
      left = tmp;
    } else if (ctx.peekVal('(')) {
      // function call
      ctx.consume();
      const args = [];
      let d = 0;
      while (ctx.pos < ctx.tok.length && !(ctx.peekVal(')') && d === 0)) {
        if (ctx.peekVal('(')) d++;
        if (ctx.peekVal(')')) d--;
        if (ctx.peekVal(',') && d === 0) { ctx.consume(); continue; }
        args.push(parseExpr(ctx));
      }
      ctx.expect(')');
      if (args.length) ctx.tac.push(`  PARAM ${args.join(', ')}`);
      const tmp = ctx.newTemp();
      ctx.tac.push(`  ${tmp} = CALL ${left}`);
      left = tmp;
    } else if (ctx.peekVal('.') || ctx.peekVal('->') || ctx.peekVal('::')) {
      const sep = ctx.consume().value;
      const member = ctx.peek()?.type === 'IDENT' ? ctx.consume().value : '?';
      left = `${left}${sep}${member}`;
    } else break;
  }
  return left;
}

function parsePrimary(ctx) {
  const t = ctx.peek();
  if (!t) return '?';
  if (t.type === 'NUMBER' || t.type === 'STRING') { ctx.consume(); return t.value; }
  if (t.value === '(') {
    ctx.consume();
    const v = parseExpr(ctx);
    ctx.expect(')');
    return v;
  }
  if (t.type === 'IDENT' || t.type === 'KEYWORD') { ctx.consume(); return t.value; }
  ctx.consume(); return t.value;
}

// ── jimpleNorm ───────────────────────────────────────────────────────────────
// Strips Jimple type prefixes and trailing semicolons from a TAC line so that
// optimizer regexes written for C-style TAC also work on Jimple IR.
//
// e.g. "  int t1 = a + 3;"   → normalised: "  t1 = a + 3"
//      "  boolean t1 = x;"   → normalised: "  t1 = x"
//      "  a = 5"             → unchanged
//
// Returns { norm, rebuild } where rebuild(newNorm) produces the Jimple or C line.
// ──────────────────────────────────────────────────────────────────────────────
const JAVA_TYPES = /^(\s+)(?:(?:boolean|byte|char|short|int|long|float|double|void|Object|String|java\.\S+|\w+\[\])\s+)(\w+)(\s*=.*?)(\s*;.*)?$/;

function jimpleNorm(rawLine) {
  // Strip any inline comment first (for folding/propagation chaining)
  const noComment = rawLine.replace(/\s*;.*$/, '');
  const m = noComment.match(JAVA_TYPES);
  if (m) {
    const [, indent, , varAndRest] = m;
    // Reconstruct: "  varAndRest" from "  TYPE varAndRest;"
    // The whole rhs after type-name stripping:
    const inner = noComment.slice(indent.length).replace(/^(?:boolean|byte|char|short|int|long|float|double|void|Object|String|java\.\S+|\w+\[\])\s+/, '').replace(/;$/, '').trim();
    const norm = `${indent}${inner}`;
    const rebuild = (newNorm) => {
      // Re-apply same type prefix and semicolon
      const typeMatch = rawLine.match(/^(\s+)((?:boolean|byte|char|short|int|long|float|double|void|Object|String|java\.\S+|\w+\[\])\s+)/);
      const prefix = typeMatch ? typeMatch[2] : '';
      const hasSemi = rawLine.trimEnd().endsWith(';');
      return `${indent}${prefix}${newNorm.trim()}${hasSemi ? ';' : ''}`;
    };
    return { norm, rebuild, isJimple: true };
  }
  return { norm: noComment, rebuild: (n) => n, isJimple: false };
}

// ═══════════════════════════════════════════════════════════
//  16 TAC OPTIMIZERS
// ═══════════════════════════════════════════════════════════
const OPTIMIZERS = {
  'constant-folding': (tac) => {
    const changed = []; const result = [];
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const { norm } = jimpleNorm(line);
      // Strip any inline comment then match num op num
      const stripped = norm.replace(/\s*;.*$/, '');
      const m = stripped.match(/^(\s+\w+)\s*=\s*(-?\d+(?:\.\d+)?)\s*([+\-*\/])\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (m) {
        const [, lhs, a, op, b] = m;
        try {
          const val = op === '+' ? +a + +b : op === '-' ? +a - +b : op === '*' ? +a * +b : +a / +b;
          const folded = Number.isInteger(val) ? val : val.toFixed(4);
          // Rebuild with original Jimple type/semicolon if needed
          const { rebuild } = jimpleNorm(line);
          result.push(rebuild(`${lhs.trim()} = ${folded}`) + `  ; folded: ${a.trim()} ${op} ${b.trim()}`);
          changed.push(i);
        } catch { result.push(line); }
      } else result.push(line);
    }
    return { optimized: result, changed, description: 'Evaluate constant expressions at compile time (e.g. 5+3 → 8, 50*4 → 200).' };
  },

  'constant-propagation': (tac) => {
    const known = {}; const changed = []; const result = [];
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const { norm, rebuild } = jimpleNorm(line);
      // detect: <var> = <number>  (bare constant assignment)
      const def = norm.match(/^\s+(\w+)\s*=\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (def) { known[def[1]] = def[2]; result.push(line); continue; }
      let newNorm = norm; let hit = false;
      for (const [vName, vVal] of Object.entries(known)) {
        // Don't replace the LHS variable itself
        const lhsMatch = newNorm.match(/^\s+(\w+)\s*=/);
        if (lhsMatch && lhsMatch[1] === vName) continue;
        const re = new RegExp(`(?<![.a-zA-Z0-9_])${vName}(?![a-zA-Z0-9_])`, 'g');
        if (re.test(newNorm)) {
          newNorm = newNorm.replace(new RegExp(`(?<![.a-zA-Z0-9_])${vName}(?![a-zA-Z0-9_])`, 'g'), vVal);
          hit = true;
        }
      }
      if (hit) { changed.push(i); result.push(rebuild(newNorm.trim()) + `  ; propagated`); }
      else result.push(line);
    }
    return { optimized: result, changed, description: 'Substitute variables with their known constant values.' };
  },
  'algebraic-simplification': (tac) => {
    const changed = []; const result = [];
    const rules = [
      [/\b(\w+)\s*\+\s*0\b/, '$1', '+ 0 → identity'],
      [/\b0\s*\+\s*(\w+)\b/, '$1', '0 + x → x'],
      [/\b(\w+)\s*\*\s*1\b/, '$1', '* 1 → identity'],
      [/\b1\s*\*\s*(\w+)\b/, '$1', '1 * x → x'],
      [/\b(\w+)\s*-\s*0\b/, '$1', '- 0 → identity'],
      [/\b(\w+)\s*\/\s*1\b/, '$1', '/ 1 → identity'],
      [/\b(\w+)\s*\*\s*0\b/, '0', '* 0 → 0'],
      [/\b0\s*\*\s*(\w+)\b/, '0', '0 * x → 0'],
    ];
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const { norm, rebuild } = jimpleNorm(line);
      let working = norm; let hit = false; let desc = '';
      for (const [re, sub, note] of rules) {
        const replaced = working.replace(re, sub);
        if (replaced !== working) { working = replaced; hit = true; desc = note; break; }
      }
      if (hit) { changed.push(i); result.push(rebuild(working.trim()) + `  ; rule: ${desc}`); }
      else result.push(line);
    }
    return { optimized: result, changed, description: 'Apply algebraic identity rules (x+0 → x, x*1 → x, x*0 → 0, etc.).' };
  },
  'strength-reduction': (tac) => {
    const changed = []; const result = [];
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const { norm, rebuild } = jimpleNorm(line);
      let hit = false;
      // x * 2^n → x << n
      const m2 = norm.match(/^(\s+\w+\s*=\s*)(\w+)\s*\*\s*(\d+)(.*)$/);
      if (m2) {
        const [, pre, v, cStr, rest] = m2;
        const c = parseInt(cStr);
        if (Number.isInteger(Math.log2(c)) && c > 1) {
          const shift = Math.log2(c);
          result.push(rebuild(`${pre.trim()} ${v} << ${shift}${rest}`.trim()) + `  ; ${v} * ${c} → ${v} << ${shift} (strength reduced)`);
          changed.push(i); hit = true;
        }
      }
      // x / 2^n → x >> n
      if (!hit) {
        const md = norm.match(/^(\s+\w+\s*=\s*)(\w+)\s*\/\s*(\d+)(.*)$/);
        if (md) {
          const [, pre, v, cStr, rest] = md;
          const c = parseInt(cStr);
          if (Number.isInteger(Math.log2(c)) && c > 1) {
            const shift = Math.log2(c);
            result.push(rebuild(`${pre.trim()} ${v} >> ${shift}${rest}`.trim()) + `  ; ${v} / ${c} → ${v} >> ${shift} (strength reduced)`);
            changed.push(i); hit = true;
          }
        }
      }
      if (!hit) result.push(line);
    }
    return { optimized: result, changed, description: 'Replace expensive operations with cheaper ones (multiply/divide by powers of 2 → shifts).' };
  },
  'copy-propagation': (tac) => {
    const copies = {}; const changed = []; const result = [];
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const { norm, rebuild } = jimpleNorm(line);
      // Detect pure copy:  dest = src  (only identifiers, no operators)
      const copyM = norm.match(/^\s+(\w+)\s*=\s*(\w+)\s*$/);
      if (copyM && !/RETURN|CALL|GOTO/.test(norm)) {
        copies[copyM[1]] = copyM[2];
        result.push(line); continue;
      }
      let newNorm = norm; let hit = false;
      for (const [dest, src] of Object.entries(copies)) {
        const lhsM = newNorm.match(/^\s+(\w+)\s*=/);
        if (lhsM && lhsM[1] === dest) { delete copies[dest]; continue; }
        const re = new RegExp(`(?<![.a-zA-Z0-9_])${dest}(?![a-zA-Z0-9_])`, 'g');
        if (re.test(newNorm)) {
          newNorm = newNorm.replace(new RegExp(`(?<![.a-zA-Z0-9_])${dest}(?![a-zA-Z0-9_])`, 'g'), src);
          hit = true;
        }
      }
      if (hit) { changed.push(i); result.push(rebuild(newNorm.trim()) + `  ; copy propagated`); }
      else result.push(line);
    }
    return { optimized: result, changed, description: 'If y = x, replace later uses of y with x, enabling further optimizations.' };
  },
  'cse': (tac) => {
    const seen = {}; const changed = []; const result = [];
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const { norm, rebuild } = jimpleNorm(line);
      const m = norm.match(/^\s+(\w+)\s*=\s*(\w+\s*[+\-*\/]\s*\w+)\s*$/);
      if (m) {
        const [, lhs, expr] = m;
        const normalized = expr.replace(/\s+/g, '');
        if (seen[normalized]) {
          result.push(rebuild(`${lhs} = ${seen[normalized]}`) + `  ; reused: ${expr.trim()} already in ${seen[normalized]}`);
          changed.push(i);
        } else { seen[normalized] = lhs; result.push(line); }
      } else result.push(line);
    }
    return { optimized: result, changed, description: 'Identify subexpressions computed more than once and reuse the first result.' };
  },
  'unreachable-code': (tac) => {
    const changed = []; const result = [];
    let unreachable = false;
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      if (/^\s+(RETURN|GOTO\s)/.test(line)) {
        result.push(line); unreachable = true; continue;
      }
      if (/^(ENTER|EXIT|L\d+:)/.test(line)) { unreachable = false; }
      if (unreachable && !/^(EXIT|L\d+:)/.test(line)) {
        result.push(`; [REMOVED unreachable] ${line.trim()}`); changed.push(i);
      } else { result.push(line); }
    }
    return { optimized: result, changed, description: 'Remove statements that can never be reached (code after an unconditional RETURN/GOTO).' };
  },
  'dead-code': (tac) => {
    // Find defined temps never used — works for both C-style (t1 = ...) and Jimple (int t1 = ...)
    const defs = {}; const uses = new Set();
    tac.forEach((line, i) => {
      const { norm } = jimpleNorm(line);
      // LHS temp definition
      const def = norm.match(/^\s+(t\d+)\s*=/);
      if (def) defs[def[1]] = i;
      // All temp variable references on RHS
      const rhs = norm.replace(/^\s+\w+\s*=\s*/, '');
      (rhs.match(/\bt\d+\b/g) || []).forEach(t => uses.add(t));
    });
    const deadVars = new Set(Object.keys(defs).filter(v => !uses.has(v)));
    const deadIdxSet = new Set([...deadVars].map(v => defs[v]));
    const changed = [...deadIdxSet];
    const result = tac.map((line, i) => deadIdxSet.has(i) ? `; [DEAD] ${line.trim()}` : line);
    return { optimized: result, changed, description: 'Remove assignments to temporaries whose values are never subsequently used.' };
  },
  'function-inlining': (tac) => {
    // Find single-instruction functions and inline call sites
    const funcs = {}; let cur = null;
    tac.forEach(line => {
      if (/^ENTER\s+(\w+)/.test(line)) { cur = line.match(/^ENTER\s+(\w+)/)[1]; funcs[cur] = []; }
      else if (/^EXIT/.test(line)) { cur = null; }
      else if (cur) funcs[cur].push(line.trim());
    });
    const changed = []; const result = [];
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const callM = line.match(/^\s+(\w+)\s*=\s*CALL\s+(\w+)/);
      if (callM && funcs[callM[2]] && funcs[callM[2]].length <= 4) {
        result.push(`  ; inlined call to ${callM[2]}:`);
        funcs[callM[2]].forEach(l => result.push(`  ${l}  ; inlined`));
        changed.push(i);
      } else result.push(line);
    }
    return { optimized: result, changed, description: 'Replace a function call with the function body directly, eliminating call overhead.' };
  },
  'function-cloning': (tac) => {
    // Simulate: find a CALL with known constant args and create specialized version
    const changed = []; const result = [];
    let cloneEmitted = false;
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const paramM = i > 0 && tac[i - 1]?.match(/^\s+PARAM\s+(\d+)/);
      const callM = line.match(/^\s+(\w+)\s*=\s*CALL\s+(\w+)/);
      if (callM && paramM && !cloneEmitted) {
        const cloneName = `${callM[2]}_c${paramM[1]}`;
        result.push(`  ; clone created: ${cloneName} specialized for arg=${paramM[1]}`);
        result.push(`  ${callM[1]} = CALL ${cloneName}  ; calls specialized clone`);
        changed.push(i); cloneEmitted = true;
      } else result.push(line);
    }
    return { optimized: result, changed, description: 'Create specialized copies of functions for specific argument values, enabling further optimization.' };
  },
  'licm': (tac) => {
    // Move loop-invariant computations before the loop's condition label
    const changed = []; const result = [];
    // Collect vars modified in loops
    let inLoop = false; const loopDefs = new Set(); const invariants = [];
    let loopStart = -1;
    for (let i = 0; i < tac.length; i++) {
      if (/^L\d+:/.test(tac[i])) { if (tac[i + 1]?.includes('IF NOT')) { inLoop = true; loopStart = i; } }
      if (/GOTO L\d+/.test(tac[i]) && inLoop) inLoop = false;
      if (inLoop) {
        const def = tac[i].match(/^\s+(\w+)\s*=\s*(.+)$/);
        if (def && !/CALL|PARAM|IF|GOTO/.test(def[2])) {
          const usedVars = def[2].match(/\b[a-zA-Z]\w*\b/g) || [];
          if (usedVars.every(v => !loopDefs.has(v))) {
            invariants.push({ idx: i, line: def[0] });
          }
          loopDefs.add(def[1]);
        }
      }
    }
    const invIdxs = new Set(invariants.map(x => x.idx));
    // Rebuild TAC: inject invariants before loop
    let injected = false;
    for (let i = 0; i < tac.length; i++) {
      if (i === loopStart && !injected && invariants.length) {
        invariants.forEach(x => { result.push(x.line + '  ; [LICM] hoisted'); changed.push(x.idx); });
        injected = true;
      }
      if (invIdxs.has(i)) result.push(`; [LICM removed from loop] ${tac[i].trim()}`);
      else result.push(tac[i]);
    }
    return { optimized: result, changed, description: 'Move loop-invariant computations outside the loop body so they execute only once.' };
  },
  'induction-var': (tac) => {
    const changed = []; const result = [];
    // Find i = i + 1 style induction variable increments inside loops
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const m = line.match(/^\s+(\w+)\s*=\s*\1\s*\+\s*(\d+)/);
      const m2 = line.match(/^\s+(\w+)\s*=\s*(\w+)\s*\+\s*(\d+)/);
      if (m) {
        // Detect derived indexing t = i * stride → replace with additive update
        result.push(line + `  ; induction var: ${m[1]} incremented by ${m[2]}`);
        if (i + 1 < tac.length) {
          const next = tac[i + 1];
          const dep = next?.match(new RegExp(`(\\w+)\\s*=\\s*${m[1]}\\s*\\*\\s*(\\d+)`));
          if (dep) {
            result.push(`  ; elim: replace ${dep[1]}=${m[1]}*${dep[2]} → additive update ${dep[1]} += ${dep[2]}  ; IVE`);
            changed.push(i + 1); i++;
          }
        }
      } else result.push(line);
    }
    return { optimized: result, changed, description: 'Eliminate derived induction variables (e.g., t = i*stride → replace with additive updates).' };
  },
  'strength-reduction-loops': (tac) => {
    const changed = []; const result = [];
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      // Detect t = i * constant inside a loop (between L and GOTO)
      const m = line.match(/^\s+(\w+)\s*=\s*(\w+)\s*\*\s*(\d+)/);
      if (m) {
        const [, tmp, loopVar, stride] = m;
        result.push(`  ${tmp} = ${tmp} + ${stride}  ; [SR in loop] ${loopVar}*${stride} → additive ${tmp}+=stride`);
        changed.push(i);
      } else result.push(line);
    }
    return { optimized: result, changed, description: 'Replace multiplications inside loops (i * stride) with cheaper additions (stride-based accumulation).' };
  },
  'loop-unrolling': (tac) => {
    // Detect a simple loop body and replicate it
    const changed = []; const result = [];
    let inLoop = false; const body = []; let loopLabel = '';
    let beforeLoop = []; let afterFirst = false;
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      if (/^L\d+:/.test(line) && tac[i + 1]?.includes('IF NOT')) {
        if (!afterFirst) { beforeLoop = [...result]; }
        inLoop = true; loopLabel = line; result.push(line); continue;
      }
      if (inLoop && /GOTO L\d+/.test(line)) {
        inLoop = false; afterFirst = true;
        result.push(line);
        // Unroll by copying body once more if body is small
        if (body.length > 0 && body.length <= 6) {
          result.push(`  ; === UNROLLED ITERATION 2 ===`);
          body.forEach((b, bi) => { result.push(b + `  ; unrolled`); changed.push(result.length - 1); });
        }
        body.length = 0; continue;
      }
      if (inLoop && !/^L\d+:/.test(line) && !/IF NOT/.test(line)) body.push(line);
      result.push(line);
    }
    return { optimized: result, changed, description: 'Replicate the loop body to reduce branch overhead. For small loops, may eliminate the loop entirely.' };
  },
  'loop-peeling': (tac) => {
    const changed = []; const result = [];
    let loopStart = -1; const body = [];
    for (let i = 0; i < tac.length; i++) {
      if (/^L\d+:/.test(tac[i]) && tac[i + 1]?.includes('IF NOT')) loopStart = i;
    }
    let peeled = false;
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      if (i === loopStart && !peeled) {
        result.push(`  ; === PEELED FIRST ITERATION ===`);
        // Emit body without the loop condition
        for (let j = i + 2; j < tac.length; j++) {
          if (/GOTO L\d+/.test(tac[j])) break;
          if (!/^L\d+:/.test(tac[j]) && !/IF NOT/.test(tac[j])) {
            result.push(tac[j] + `  ; peeled`); changed.push(j);
          }
        }
        result.push(`  ; === MAIN LOOP (remaining iterations) ===`);
        peeled = true;
      }
      result.push(line);
    }
    return { optimized: result, changed, description: 'Execute the first loop iteration before the loop, allowing more optimizations inside the main loop.' };
  },
  'loop-fusion': (tac) => {
    // Detect two consecutive loops with the same bounds and fuse their bodies
    const changed = []; const result = [];
    const loops = [];
    let i = 0;
    while (i < tac.length) {
      if (/^L\d+:/.test(tac[i]) && tac[i + 1]?.includes('IF NOT')) {
        const start = i; const body = [];
        i += 2;
        while (i < tac.length && !/GOTO L\d+/.test(tac[i])) { body.push(tac[i]); i++; }
        const gotoLine = tac[i] || ''; i++;
        const after = tac[i]; i++;
        loops.push({ start, body, gotoLine, after });
      } else i++;
    }
    if (loops.length >= 2) {
      result.push(`  ; === FUSED LOOP (merged ${loops.length} loops) ===`);
      result.push(loops[0].gotoLine.match(/(L\d+)/)[1] + ':');
      result.push(loops[0].body[0]?.replace(/IF NOT.*/, `IF NOT ... GOTO AFTER_FUSED`) || tac[loops[0].start + 1]);
      loops.forEach((lp, li) => {
        result.push(`  ; -- body from loop ${li + 1} --`);
        lp.body.forEach(b => { result.push(b + `  ; fused`); changed.push(result.length - 1); });
      });
      result.push(`  GOTO FUSED_COND`);
      result.push(`AFTER_FUSED:`);
    } else {
      result.push(...tac);
      result.push(`  ; (need 2+ loops to fuse)`);
    }
    return { optimized: result, changed, description: 'Combine two adjacent loops with identical iteration spaces into a single loop, reducing loop overhead.' };
  }
};

// ═══════════════════════════════════════════════════════════
//  GCC COMPILER  (C → assembly for O0/O1/O2/O3/Os)
// ═══════════════════════════════════════════════════════════
async function compileC(code) {
  const id = crypto.randomBytes(6).toString('hex');
  const srcFile = path.join(os.tmpdir(), `mc_${id}.c`);
  fs.writeFileSync(srcFile, code, 'utf8');
  const results = {};
  for (const level of ['O0', 'O1', 'O2', 'O3', 'Os']) {
    const outFile = path.join(os.tmpdir(), `mc_${id}_${level}.s`);
    await new Promise(resolve => {
      exec(`gcc -${level} -S -masm=intel -fno-asynchronous-unwind-tables -o "${outFile}" "${srcFile}" 2>&1`, { timeout: 10000 }, (err, stdout) => {
        if (err) {
          // stdout contains the merged stderr (2>&1) — real GCC diagnostics
          const detail = (stdout || '').trim() || err.message;
          results[level] = { asm: null, error: detail }; resolve(); return;
        }
        let raw = '';
        try { raw = fs.readFileSync(outFile, 'utf8'); } catch (_) { }
        try { fs.unlinkSync(outFile); } catch (_) { }
        const cleaned = raw.split('\n').filter(l => {
          const t = l.trim();
          if (!t) return true;
          if (t.startsWith('#')) return false;
          if (/^\.(file|ident|intel_syntax|text|globl|type|size|section|align|p2align|cfi_|hidden|weak|string|long|byte|word|quad|zero|addrsig|note|build_id)/.test(t)) return false;
          if (/^[0-9]+:$/.test(t)) return false;
          return true;
        }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
        results[level] = { asm: cleaned || '(empty)', error: null };
        resolve();
      });
    });
  }
  try { fs.unlinkSync(srcFile); } catch (_) { }
  return results;
}

// ═══════════════════════════════════════════════════════════
//  JAVA COMPILER  (Java → JVM bytecode via javac + javap)
// ═══════════════════════════════════════════════════════════
async function compileJava(code) {
  const id = crypto.randomBytes(6).toString('hex');
  const tmpDir = path.join(os.tmpdir(), `mc_java_${id}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  // Extract public class name
  const classMatch = code.match(/public\s+class\s+(\w+)/);
  const className = classMatch ? classMatch[1] : 'Main';
  const srcFile = path.join(tmpDir, `${className}.java`);
  fs.writeFileSync(srcFile, code, 'utf8');
  const result = await new Promise(resolve => {
    exec(`javac "${srcFile}" -d "${tmpDir}" 2>&1`, { timeout: 15000 }, (compileErr, stdout) => {
      if (compileErr) { resolve({ bytecode: null, error: stdout || compileErr.message }); return; }
      exec(`javap -c -p "${path.join(tmpDir, className + '.class')}" 2>&1`, { timeout: 5000 }, (err2, javapOut) => {
        resolve({ bytecode: err2 ? null : javapOut, error: err2 ? err2.message : null });
      });
    });
  });
  try { fs.rmSync(tmpDir, { recursive: true }); } catch (_) { }
  return result;
}

// ── generateJimple ────────────────────────────────────────────────────────────
// Compiles Java source with javac -g (debug symbols) then runs JimpleHelper
// (ASM 9.7-based .class reader) to produce real Jimple-style 3-address code.
// Returns string[] matching the same shape as generateTAC() for C.
// ──────────────────────────────────────────────────────────────────────────────
const SOOT_DIR = path.join(__dirname, 'soot');
const JIMPLE_CP = [
  path.join(SOOT_DIR, 'asm.jar'),
  path.join(SOOT_DIR, 'asm-tree.jar'),
  path.join(SOOT_DIR, 'asm-util.jar'),
  SOOT_DIR,
].join(path.delimiter);

async function generateJimple(code) {
  const id = crypto.randomBytes(6).toString('hex');
  const tmpDir = path.join(os.tmpdir(), `mc_jimple_${id}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const classMatch = code.match(/public\s+class\s+(\w+)/);
  const className = classMatch ? classMatch[1] : 'Main';
  const srcFile = path.join(tmpDir, `${className}.java`);
  fs.writeFileSync(srcFile, code, 'utf8');

  const tac = await new Promise(resolve => {
    // Compile with -g so local variable names appear in the .class debug table
    exec(`javac -g "${srcFile}" -d "${tmpDir}" 2>&1`, { timeout: 15000 }, (cErr, cOut) => {
      if (cErr) {
        resolve([`  ; javac error: ${(cOut || cErr.message).split('\n')[0]}`]);
        return;
      }
      // Run JimpleHelper — prints Jimple IR to stdout
      const cmd = `java -cp "${JIMPLE_CP}" JimpleHelper "${tmpDir}" "${className}" 2>/dev/null`;
      exec(cmd, { timeout: 15000 }, (jErr, jOut) => {
        if (jErr || !jOut.trim()) {
          resolve([`  ; Jimple generation error: ${jErr ? jErr.message : 'no output'}`]);
          return;
        }
        // Parse output into TAC lines; convert "=== METHOD ===" headers
        const lines = [];
        for (const raw of jOut.split('\n')) {
          const line = raw.trimEnd();
          if (!line) continue;
          if (line.startsWith('=== Jimple:')) {
            const sig = line.replace('=== Jimple:', '').replace('===', '').trim();
            lines.push(`ENTER ${sig}`);
          } else if (line.startsWith('=== END')) {
            const nm = line.replace('=== END', '').replace('===', '').trim();
            lines.push(`EXIT ${nm}`);
          } else {
            lines.push(line);
          }
        }
        resolve(lines.length ? lines : [`  ; (no Jimple output)`]);
      });
    });
  });

  try { fs.rmSync(tmpDir, { recursive: true }); } catch (_) { }
  return tac;
}



// ═══════════════════════════════════════════════════════════
//  API  /api/pipeline
// ═══════════════════════════════════════════════════════════
app.post('/api/pipeline', async (req, res) => {
  const { code, language = 'c', technique } = req.body;
  if (!code || typeof code !== 'string') return res.status(400).json({ error: 'No code provided' });
  if (code.length > 15000) return res.status(400).json({ error: 'Code too long' });

  try {
    // Step 1: Tokenize
    const tokens = tokenize(code);

    // Step 2: Generate TAC — use real Jimple IR for Java, custom parser for C
    let tac;
    if (language === 'java') {
      tac = await generateJimple(code);
    } else {
      try { tac = generateTAC(code); }
      catch (e) { tac = [`  ; TAC error: ${e.message}`]; }
    }

    // Step 3: Apply optimization
    const optimizer = OPTIMIZERS[technique];
    let optResult = { optimized: tac, changed: [], description: 'No optimizer selected.' };
    if (optimizer) {
      try { optResult = optimizer(tac); } catch (e) { optResult.description += ` (error: ${e.message})`; }
    }

    // Step 4: Compile to target
    let target = {};
    if (language === 'java') {
      const jr = await compileJava(code);
      target = { java: jr };
    } else {
      target = await compileC(code);
    }

    res.json({
      tokens: tokens.slice(0, 200),
      tac,
      optimization: { description: optResult.description, changed: optResult.changed },
      optimizedTac: optResult.optimized,
      target,
      language
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// Keep old /api/compile for backwards compatibility
app.post('/api/compile', async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ error: 'No code' });
  const target = await compileC(code);
  res.json({ results: target });
});

// ═══════════════════════════════════════════════════════════
//  /api/full-pipeline  — run ALL 16 optimizers sequentially
//  Output TAC of step N becomes input TAC of step N+1
// ═══════════════════════════════════════════════════════════
const TECHNIQUE_CHAIN = [
  // ── Scalar Optimizations ─────────────────────────────
  { id: 'constant-propagation', num: 1, name: 'Constant Propagation' },
  { id: 'constant-folding', num: 2, name: 'Constant Folding' },
  { id: 'algebraic-simplification', num: 3, name: 'Algebraic Simplification' },
  { id: 'strength-reduction', num: 4, name: 'Strength Reduction' },
  { id: 'copy-propagation', num: 5, name: 'Copy Propagation' },
  { id: 'cse', num: 6, name: 'Common Subexpression Elimination' },
  { id: 'unreachable-code', num: 7, name: 'Unreachable Code Elimination' },
  { id: 'dead-code', num: 8, name: 'Dead Code Elimination' },
  // ── Loop Optimizations ───────────────────────────────
  { id: 'licm', num: 9, name: 'Loop Invariant Code Motion' },
  { id: 'induction-var', num: 10, name: 'Induction Variable Elimination' },
  { id: 'strength-reduction-loops', num: 11, name: 'Strength Reduction in Loops' },
  { id: 'loop-unrolling', num: 12, name: 'Loop Unrolling' },
  { id: 'loop-peeling', num: 13, name: 'Loop Peeling' },
  { id: 'loop-fusion', num: 14, name: 'Loop Fusion' },
  // ── Procedural Optimizations ─────────────────────────
  { id: 'function-inlining', num: 15, name: 'Function Inlining' },
  { id: 'function-cloning', num: 16, name: 'Function Cloning' },
];


app.post('/api/full-pipeline', async (req, res) => {
  const { code, language = 'c' } = req.body;
  if (!code || typeof code !== 'string') return res.status(400).json({ error: 'No code provided' });
  if (code.length > 15000) return res.status(400).json({ error: 'Code too long' });

  try {
    // Tokenize once
    const tokens = tokenize(code).slice(0, 200);

    // Generate initial TAC — Jimple IR for Java, custom parser for C
    let currentTac;
    if (language === 'java') {
      currentTac = await generateJimple(code);
    } else {
      try { currentTac = generateTAC(code); }
      catch (e) { currentTac = [`  ; TAC parse error: ${e.message}`]; }
    }

    const initialTac = [...currentTac];
    const steps = [];

    // Run each optimizer in sequence
    for (const tech of TECHNIQUE_CHAIN) {
      const optimizer = OPTIMIZERS[tech.id];
      const tacBefore = [...currentTac];
      let result;

      if (!optimizer) {
        result = { optimized: currentTac, changed: [], description: 'Optimizer not found.' };
      } else {
        try {
          result = optimizer(currentTac);
        } catch (e) {
          result = { optimized: currentTac, changed: [], description: `Error: ${e.message}` };
        }
      }

      const hadChanges = result.changed && result.changed.length > 0;
      // Feed optimized TAC into next step
      currentTac = result.optimized;

      steps.push({
        num: tech.num,
        id: tech.id,
        name: tech.name,
        description: result.description,
        tacBefore,
        tacAfter: result.optimized,
        changed: result.changed || [],
        hadChanges
      });
    }

    // Final target code compilation
    let target = {};
    if (language === 'java') {
      target = { java: await compileJava(code) };
    } else {
      target = await compileC(code);
    }

    res.json({ tokens, initialTac, steps, finalTac: currentTac, target, language });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => console.log(`\n🚀 Mini-Compiler running at http://localhost:${PORT}\n`));
