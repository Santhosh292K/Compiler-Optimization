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
  const cleaned = collapseSingleUseTemps(tac);
  return cleaned.length ? cleaned : ['  ; (no statements detected)'];
}

// ── collapseSingleUseTemps ────────────────────────────────────────────────────
// After the recursive-descent parser runs, the TAC often has patterns like:
//   t1 = 50 * 4
//   x  = t1
// where t1 is introduced merely to carry a result into a named variable.
// If a temp is defined exactly once AND referenced exactly once (on the very
// next instruction as a plain `dest = tN` copy), we merge them:
//   x = 50 * 4
// This keeps 3-address structure but removes useless indirections.
// ─────────────────────────────────────────────────────────────────────────────
function collapseSingleUseTemps(tac) {
  let result = [...tac];
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < result.length - 1; i++) {
      // Match a temp definition:  "  tN = <rhs>"  (no CALL, no GOTO etc.)
      const defM = result[i].match(/^(\s+)(t\d+)\s*=\s*(.+)$/);
      if (!defM) continue;
      const [, indent, tmp, rhs] = defM;
      // Skip if rhs contains the temp itself (self-referential) or is a CALL
      if (rhs.includes(tmp)) continue;
      // Count ALL occurrences of this temp name across the whole list
      const re = new RegExp(`\\b${tmp}\\b`);
      let totalUses = 0;
      for (const line of result) {
        const matches = line.match(new RegExp(`\\b${tmp}\\b`, 'g'));
        if (matches) totalUses += matches.length;
      }
      // The definition line itself counts as one occurrence, so net uses = totalUses - 1
      if (totalUses !== 2) continue; // must appear exactly twice: def + one use

      // The single use must be on the very next non-label line as `  dest = tN`
      const useM = result[i + 1].match(new RegExp(`^(\\s+)(\\w[\\w.\\[\\]]*)\\s*=\\s*${tmp}\\s*$`));
      if (!useM) continue;
      const [, ind2, dest] = useM;
      // Merge: replace the use-line with `dest = rhs`, remove the def-line
      result[i + 1] = `${ind2}${dest} = ${rhs}`;
      result.splice(i, 1);
      changed = true;
      break;
    }
  }
  return result;
}

const TYPE_KW = new Set(['int', 'void', 'float', 'double', 'char', 'long', 'short', 'unsigned', 'byte', 'boolean', 'String', 'var', 'Object', 'auto']);


function parseToplevel(ctx) {
  while (ctx.pos < ctx.tok.length) {
    const t = ctx.peek();
    if (!t) break;

    // closing brace – end of class/block
    if (t.value === '}') { ctx.consume(); return; }

    // annotations: @Override, @SuppressWarnings("...") …
    if (t.value === '@') {
      ctx.consume();
      if (ctx.peekType('IDENT')) ctx.consume();
      if (ctx.peekVal('(')) {
        let d = 1; ctx.consume();
        while (ctx.pos < ctx.tok.length && d > 0) {
          const v = ctx.consume().value;
          if (v === '(') d++; if (v === ')') d--;
        }
      }
      continue;
    }

    // visibility / modifier keywords alone on a token
    if (['public', 'private', 'protected', 'static', 'final', 'abstract',
      'synchronized', 'native', 'transient', 'volatile', 'strictfp'].includes(t.value)) {
      ctx.consume(); continue;
    }

    // class / interface / enum declaration
    if (t.value === 'class' || t.value === 'interface' || t.value === 'enum') {
      ctx.consume();
      if (ctx.peek()?.type === 'IDENT') ctx.consume();          // name
      // skip generics, extends, implements …
      while (ctx.pos < ctx.tok.length && ctx.peek().value !== '{' && ctx.peek().value !== ';') ctx.consume();
      if (ctx.peekVal('{')) { ctx.consume(); parseToplevel(ctx); }
      continue;
    }

    // function / method definition: TYPE [<generics>] [[] ] IDENT (
    // We look ahead to find the pattern  <type-ish> <IDENT> (
    if (TYPE_KW.has(t.value) || t.type === 'KEYWORD' || t.type === 'IDENT') {
      // Scan forward to find IDENT followed by '('
      let la = 0;
      // skip generic return type  <T>
      if (ctx.peek(la)?.value === '<') {
        let d = 1; la++;
        while (la < 30 && d > 0) {
          const v = ctx.peek(la)?.value;
          if (v === '<') d++; if (v === '>') d--;
          la++;
        }
      }
      // skip type (may be multi-word in C: unsigned long)
      let retLa = la;
      while (la < 10 && ctx.peek(la)?.type === 'KEYWORD' && TYPE_KW.has(ctx.peek(la)?.value)) la++;
      if (la === retLa) la++;   // consume at least the first token as return type
      // skip array brackets on return type
      while (ctx.peek(la)?.value === '[' && ctx.peek(la + 1)?.value === ']') la += 2;
      const nameTok = ctx.peek(la);
      const parenTok = ctx.peek(la + 1);
      if (nameTok?.type === 'IDENT' && parenTok?.value === '(') {
        // consume up to and including function name
        for (let i = 0; i < la; i++) ctx.consume();
        const fname = ctx.consume().value;
        ctx.consume(); // '('
        // Parse param list: collect IDENT tokens that FOLLOW a type keyword/ident
        const params = [];
        let depth = 0;
        let lastWasType = false;
        while (ctx.pos < ctx.tok.length && !(ctx.peekVal(')') && depth === 0)) {
          const p = ctx.peek();
          if (p.value === '(') { depth++; ctx.consume(); lastWasType = false; continue; }
          if (p.value === ')') { depth--; ctx.consume(); lastWasType = false; continue; }
          if (p.value === ',') { ctx.consume(); lastWasType = false; continue; }
          // array brackets following a type or after param name
          if (p.value === '[' || p.value === ']' || p.value === '*' || p.value === '&') { ctx.consume(); continue; }
          // generics on param type e.g. List<Integer> list
          if (p.value === '<') {
            let d = 1; ctx.consume();
            while (ctx.pos < ctx.tok.length && d > 0) {
              const v = ctx.consume().value;
              if (v === '<') d++; if (v === '>') d--;
            }
            continue;
          }
          // varargs: int...
          if (p.value === '.') { ctx.consume(); continue; }
          if (p.type === 'IDENT' || p.type === 'KEYWORD') {
            ctx.consume();
            if (lastWasType && depth === 0) {
              // this token is the param NAME (follows a type)
              params.push(p.value);
              lastWasType = false;
            } else {
              lastWasType = true;  // this is a type token; next IDENT will be the name
            }
          } else {
            ctx.consume(); lastWasType = false;
          }
        }
        ctx.expect(')');
        // skip throws / interface method extras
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
    }

    // fallback – skip one token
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

  // Skip lone modifiers / annotations
  if (['public', 'private', 'protected', 'static', 'final', 'abstract',
    'synchronized', 'native', 'transient', 'volatile'].includes(t.value)) {
    ctx.consume(); return;
  }
  if (t.value === '@') {
    ctx.consume();
    if (ctx.peekType('IDENT')) ctx.consume();
    if (ctx.peekVal('(')) {
      let d = 1; ctx.consume();
      while (ctx.pos < ctx.tok.length && d > 0) {
        const v = ctx.consume().value;
        if (v === '(') d++; if (v === ')') d--;
      }
    }
    return;
  }

  // Closing brace – end of block
  if (t.value === '}') return;

  // Empty statement
  if (t.value === ';') { ctx.consume(); return; }

  // Labelled statement (e.g. outer: for ...)
  if (t.type === 'IDENT' && ctx.peek(1)?.value === ':') {
    ctx.tac.push(`${t.value}:`);
    ctx.consume(); ctx.consume();
    parseStatement(ctx); return;
  }

  // return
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

  // break / continue
  if (t.value === 'break' || t.value === 'continue') {
    ctx.consume();
    if (ctx.peekType('IDENT')) ctx.consume(); // optional label
    ctx.tac.push(`  ${t.value.toUpperCase()}`);
    ctx.expect(';'); return;
  }

  // throw
  if (t.value === 'throw') {
    ctx.consume();
    const val = parseExpr(ctx);
    ctx.tac.push(`  THROW ${val}`);
    ctx.expect(';'); return;
  }

  // for loop
  if (t.value === 'for') {
    ctx.consume(); ctx.expect('(');
    if (!ctx.peekVal(';')) parseStatement(ctx); else ctx.consume();
    const condLabel = ctx.newLabel();
    const bodyLabel = ctx.newLabel();
    const afterLabel = ctx.newLabel();
    ctx.tac.push(`${condLabel}:`);
    if (!ctx.peekVal(';')) {
      const cond = parseExpr(ctx);
      ctx.tac.push(`  IF NOT ${cond} GOTO ${afterLabel}`);
    }
    ctx.expect(';');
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

  // do-while loop
  if (t.value === 'do') {
    ctx.consume();
    const doLabel = ctx.newLabel();
    ctx.tac.push(`${doLabel}:`);
    if (ctx.peekVal('{')) { ctx.consume(); parseBlock(ctx); } else parseStatement(ctx);
    ctx.expect('while'); ctx.expect('(');
    const cond = parseExpr(ctx);
    ctx.expect(')'); ctx.expect(';');
    ctx.tac.push(`  IF ${cond} GOTO ${doLabel}`);
    return;
  }

  // if-else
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

  // switch
  if (t.value === 'switch') {
    ctx.consume(); ctx.expect('(');
    const val = parseExpr(ctx);
    ctx.expect(')'); ctx.expect('{');
    const exitLabel = ctx.newLabel();
    ctx.tac.push(`  SWITCH ${val}`);
    while (ctx.pos < ctx.tok.length && !ctx.peekVal('}')) {
      if (ctx.peekVal('case')) {
        ctx.consume();
        const cv = parseExpr(ctx); ctx.expect(':');
        ctx.tac.push(`  CASE ${cv}:`);
      } else if (ctx.peekVal('default')) {
        ctx.consume(); ctx.expect(':');
        ctx.tac.push(`  DEFAULT:`);
      } else if (ctx.peekVal('break')) {
        ctx.consume(); ctx.expect(';');
        ctx.tac.push(`  GOTO ${exitLabel}`);
      } else {
        parseStatement(ctx);
      }
    }
    ctx.expect('}');
    ctx.tac.push(`${exitLabel}:`);
    return;
  }

  // try-catch-finally: skip body but note it
  if (t.value === 'try') {
    ctx.consume();
    ctx.tac.push(`  ; try {`);
    if (ctx.peekVal('{')) {
      ctx.consume(); parseBlock(ctx);
    }
    ctx.tac.push(`  ; } catch/finally`);
    while (ctx.peekVal('catch') || ctx.peekVal('finally')) {
      ctx.consume();
      if (ctx.peekVal('(')) {
        let d1 = 1; ctx.consume();
        while (ctx.pos < ctx.tok.length && d1 > 0) {
          const v = ctx.consume().value;
          if (v === '(') d1++; if (v === ')') d1--;
        }
      }
      if (ctx.peekVal('{')) { ctx.consume(); parseBlock(ctx); }
    }
    return;
  }

  // variable declaration: TYPE [<generic>] [[] ] name [= expr] [, name2] ;
  if (TYPE_KW.has(t.value) ||
    (t.type === 'KEYWORD' && ['int', 'float', 'double', 'char', 'boolean', 'byte', 'short', 'long', 'void'].includes(t.value))) {
    ctx.consume(); // type
    // generics: List<Integer>
    if (ctx.peekVal('<')) {
      let d = 1; ctx.consume();
      while (ctx.pos < ctx.tok.length && d > 0) {
        const v = ctx.consume().value;
        if (v === '<') d++; if (v === '>') d--;
      }
    }
    // array type: int[]
    while (ctx.peekVal('[') && ctx.peek(1)?.value === ']') { ctx.consume(); ctx.consume(); }
    if (!ctx.peekType('IDENT')) { skipToSemicolon(ctx); return; }
    const varName = ctx.consume().value;
    while (ctx.peekVal('[') && ctx.peek(1)?.value === ']') { ctx.consume(); ctx.consume(); }

    function emitVarInit(vName) {
      if (ctx.peekVal('=')) {
        ctx.consume();
        if (ctx.peekVal('new')) {
          ctx.consume(); // 'new'
          const cname = ctx.peek()?.type === 'IDENT' ? ctx.consume().value : 'Object';
          // generics on new: new ArrayList<>()
          if (ctx.peekVal('<')) {
            let d = 1; ctx.consume();
            while (ctx.pos < ctx.tok.length && d > 0) {
              const v = ctx.consume().value;
              if (v === '<') d++; if (v === '>') d--;
            }
          }
          if (ctx.peekVal('[')) {
            // new array: new int[n]
            ctx.consume();
            const sz = ctx.peekVal(']') ? '' : parseExpr(ctx);
            ctx.expect(']');
            ctx.tac.push(`  ${vName} = newarray ${cname}[${sz}]`);
            // optional initialiser block {1,2,3}
            if (ctx.peekVal('{')) {
              let d = 1; ctx.consume();
              while (ctx.pos < ctx.tok.length && d > 0) { const v = ctx.consume().value; if (v === '{') d++; if (v === '}') d--; }
            }
          } else if (ctx.peekVal('(')) {
            // constructor call
            const args = [];
            ctx.consume();
            let d = 0;
            while (ctx.pos < ctx.tok.length && !(ctx.peekVal(')') && d === 0)) {
              if (ctx.peekVal('(')) d++;
              if (ctx.peekVal(')')) { if (d === 0) break; d--; }
              if (ctx.peekVal(',') && d === 0) { ctx.consume(); continue; }
              args.push(parseExpr(ctx));
            }
            ctx.expect(')');
            if (args.length) ctx.tac.push(`  PARAM ${args.join(', ')}`);
            ctx.tac.push(`  ${vName} = new ${cname}()`);
          } else {
            ctx.tac.push(`  ${vName} = new ${cname}`);
          }
        } else if (ctx.peekVal('{')) {
          // array initialiser {1,2,3}
          const elems = [];
          ctx.consume();
          while (!ctx.peekVal('}') && ctx.pos < ctx.tok.length) {
            if (ctx.peekVal(',')) { ctx.consume(); continue; }
            elems.push(parseExpr(ctx));
          }
          ctx.expect('}');
          ctx.tac.push(`  ${vName} = {${elems.join(', ')}}`);
        } else {
          const res = parseExpr(ctx);
          ctx.tac.push(`  ${vName} = ${res}`);
        }
      } else {
        ctx.tac.push(`  ${vName} = 0`);
      }
    }

    emitVarInit(varName);
    while (ctx.peekVal(',')) {
      ctx.consume();
      if (ctx.peek()?.type === 'IDENT') {
        const v2 = ctx.consume().value;
        emitVarInit(v2);
      }
    }
    ctx.expect(';'); return;
  }

  // expression statement: assignment, function call, ++x, etc.
  if (t.type === 'IDENT' || t.type === 'KEYWORD' ||
    t.value === '++' || t.value === '--' || t.value === '(' || t.value === 'new') {
    parseExpr(ctx);
    ctx.expect(';');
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
  // Normalise: remove all spaces from token stream for robust matching
  const s = toks.map(t => t.value).join('').replace(/\s+/g, '');
  const inc = s.match(/^(\w+)\+\+$/);
  const dec = s.match(/^(\w+)--$/);
  const addEq = s.match(/^(\w+)\+=(.+)$/);
  const subEq = s.match(/^(\w+)-=(.+)$/);
  const mulEq = s.match(/^(\w+)\*=(.+)$/);
  const divEq = s.match(/^(\w+)\/=(.+)$/);
  if (inc) ctx.tac.push(`  ${inc[1]} = ${inc[1]} + 1`);
  else if (dec) ctx.tac.push(`  ${dec[1]} = ${dec[1]} - 1`);
  else if (addEq) ctx.tac.push(`  ${addEq[1]} = ${addEq[1]} + ${addEq[2]}`);
  else if (subEq) ctx.tac.push(`  ${subEq[1]} = ${subEq[1]} - ${subEq[2]}`);
  else if (mulEq) { const tmp = ctx.newTemp(); ctx.tac.push(`  ${tmp} = ${mulEq[1]} * ${mulEq[2]}`); ctx.tac.push(`  ${mulEq[1]} = ${tmp}`); }
  else if (divEq) { const tmp = ctx.newTemp(); ctx.tac.push(`  ${tmp} = ${divEq[1]} / ${divEq[2]}`); ctx.tac.push(`  ${divEq[1]} = ${tmp}`); }
  else {
    // Fall back to full expression parser on the deferred tokens
    const clone = Object.assign(Object.create(Object.getPrototypeOf(ctx)), ctx, { tok: toks, pos: 0, tac: [] });
    parseExpr(clone);
    ctx.tac.push(...clone.tac);
  }
}

// Expression parser — returns identifier/temp holding the result
function parseExpr(ctx) {
  return parseAssign(ctx);
}

function parseAssign(ctx) {
  // Remember how many TAC lines existed *before* we parse the LHS.
  // This lets us detect if the LHS was an array access that emitted a
  // spurious READ:  t = arr[idx]  --  which we must remove and replace
  // with a direct STORE:  arr[idx] = rhs.
  const tacLenBeforeLHS = ctx.tac.length;
  const left = parseOr(ctx);
  const op = ctx.peek();
  const COMPOUND = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=']);
  if (op && COMPOUND.has(op.value)) {
    ctx.consume();

    // ─── Resolve array / field LHS ───────────────────────────────────────
    // If the last line emitted for the LHS is  "  left = arr[idx]"  then
    // `left` is a READ temp.  Remove it and set assignTarget = arr[idx].
    let assignTarget = left;
    const lhsLastIdx = ctx.tac.length - 1;
    if (lhsLastIdx >= tacLenBeforeLHS) {
      const lastLhsLine = ctx.tac[lhsLastIdx];
      // Match:  "  tN = expr[something]"  where tN === left
      const arrM = lastLhsLine?.match(new RegExp(
        `^(\\s+)${left.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*(.+\\[.+\\])\\s*$`
      ));
      if (arrM) {
        ctx.tac.splice(lhsLastIdx, 1); // remove spurious read
        assignTarget = arrM[2];         // e.g.  a[i]  or  a[t3]
      }
    }
    // ─────────────────────────────────────────────────────────────────────

    const right = parseAssign(ctx);
    if (op.value === '=') {
      ctx.tac.push(`  ${assignTarget} = ${right}`);
    } else {
      const baseOp = op.value.replace('=', '').replace(/^([+\-*\/&|^]|<<|>>>|>>).*/, '$1');
      const tmp = ctx.newTemp();
      ctx.tac.push(`  ${tmp} = ${assignTarget} ${baseOp} ${right}`);
      ctx.tac.push(`  ${assignTarget} = ${tmp}`);
    }
    return assignTarget;
  }
  // ternary: cond ? a : b
  if (ctx.peekVal('?')) {
    ctx.consume();
    const thenV = parseAssign(ctx);
    ctx.expect(':');
    const elseV = parseAssign(ctx);
    const tmp = ctx.newTemp();
    const eL = ctx.newLabel(); const eE = ctx.newLabel();
    ctx.tac.push(`  IF NOT ${left} GOTO ${eL}`);
    ctx.tac.push(`  ${tmp} = ${thenV}`);
    ctx.tac.push(`  GOTO ${eE}`);
    ctx.tac.push(`${eL}:`);
    ctx.tac.push(`  ${tmp} = ${elseV}`);
    ctx.tac.push(`${eE}:`);
    return tmp;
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
const parseAnd = (ctx) => parseBinary(ctx, ['&&'], parseBitOr);
const parseBitOr = (ctx) => parseBinary(ctx, ['|'], parseBitXor);
const parseBitXor = (ctx) => parseBinary(ctx, ['^'], parseBitAnd);
const parseBitAnd = (ctx) => parseBinary(ctx, ['&'], parseEq);
const parseEq = (ctx) => parseBinary(ctx, ['==', '!='], parseRel);
const parseRel = (ctx) => parseBinary(ctx, ['<', '>', '<=', '>='], parseShift);
const parseShift = (ctx) => parseBinary(ctx, ['<<', '>>', '>>>'], parseAdd);
const parseAdd = (ctx) => parseBinary(ctx, ['+', '-'], parseMul);
const parseMul = (ctx) => parseBinary(ctx, ['*', '/', '%'], parseUnary);

function parseUnary(ctx) {
  const t = ctx.peek();
  if (!t) return '?';

  // cast:  (TYPE) expr  — only if followed by a type token then ')'
  if (t.value === '(') {
    const p1 = ctx.peek(1);
    const p2 = ctx.peek(2);
    if ((TYPE_KW.has(p1?.value) || p1?.type === 'IDENT') && p2?.value === ')') {
      ctx.consume(); // (
      const castType = ctx.consume().value;
      ctx.consume(); // )
      const val = parseUnary(ctx);
      const tmp = ctx.newTemp();
      ctx.tac.push(`  ${tmp} = (${castType}) ${val}`);
      return tmp;
    }
  }

  if (t.value === '-' || t.value === '!' || t.value === '~') {
    const op = ctx.consume().value;
    const val = parseUnary(ctx);
    const tmp = ctx.newTemp();
    ctx.tac.push(`  ${tmp} = ${op}${val}`);
    return tmp;
  }
  // Prefix increment/decrement: ++x / --x
  if (t.value === '++' || t.value === '--') {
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
    const t = ctx.peek();
    if (!t) break;

    if (t.value === '++' || t.value === '--') {
      ctx.consume();
      const tmp = ctx.newTemp();
      ctx.tac.push(`  ${tmp} = ${left}`);
      ctx.tac.push(`  ${left} = ${left} ${t.value[0]} 1`);
      left = tmp; // Postfix returns the value *before* increment
    } else if (t.value === '[') {
      ctx.consume();
      const idx = parseExpr(ctx);
      ctx.expect(']');
      const tmp = ctx.newTemp();
      ctx.tac.push(`  ${tmp} = ${left}[${idx}]`);
      left = tmp;
    } else if (t.value === '(') {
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
    } else if (t.value === '.' || t.value === '->' || t.value === '::') {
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
  if (t.value === 'new') {
    ctx.consume(); // 'new'
    let type = ctx.consume().value; // type name
    if (ctx.peekVal('[')) { // new array
      ctx.consume(); // '['
      const size = parseExpr(ctx);
      ctx.expect(']'); // ']'
      return `new ${type}[${size}]`;
    } else if (ctx.peekVal('(')) { // new object (constructor call)
      ctx.consume(); // '('
      const args = [];
      let d = 0;
      while (ctx.pos < ctx.tok.length && !(ctx.peekVal(')') && d === 0)) {
        if (ctx.peekVal('(')) d++;
        if (ctx.peekVal(')')) d--;
        if (ctx.peekVal(',') && d === 0) { ctx.consume(); continue; }
        args.push(parseExpr(ctx));
      }
      ctx.expect(')');
      const tmp = ctx.newTemp();
      if (args.length) ctx.tac.push(`  PARAM ${args.join(', ')}`);
      ctx.tac.push(`  ${tmp} = NEW ${type}`);
      return tmp;
    }
    return `new ${type}`; // Should not happen often without () or []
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

// ─────────────────────────────────────────────────────────────────────────────
// parseLoopRegions(tac)
// Handles BOTH loop patterns:
//   C TAC:    condLabel: / [temp=cond] / IF NOT cond GOTO Lafter / body / GOTO condLabel
//   Java TAC: Lcond: / if var >= N goto Lafter / body / goto Lcond
// ─────────────────────────────────────────────────────────────────────────────
function parseLoopRegions(tac) {
  const regions = [];
  for (let i = 0; i < tac.length; i++) {
    if (!/^L\d+:/.test(tac[i])) continue;
    const condLabel = tac[i].replace(':', '').trim();

    let exitBranchIdx = -1, afterLabel = '', cond = '';
    for (let k = i + 1; k <= i + 5 && k < tac.length; k++) {
      // FIX: was /^s+IF NOTs+(.+?)s+GOTOs+(Ld+)/ — missing all backslashes
      let m = tac[k].match(/^\s+IF NOT\s+(.+?)\s+GOTO\s+(L\d+)/);
      if (m) { exitBranchIdx = k; cond = m[1]; afterLabel = m[2]; break; }
      // FIX: was /^s+ifs+(.+?)s+gotos+(Ld+)/i
      m = tac[k].match(/^\s+if\s+(.+?)\s+goto\s+(L\d+)/i);
      if (m) { exitBranchIdx = k; cond = m[1]; afterLabel = m[2]; break; }
    }
    if (exitBranchIdx < 0) continue;

    let backEdgeIdx = -1;
    for (let j = exitBranchIdx + 1; j < tac.length; j++) {
      // FIX: was new RegExp('^\s+[Gg][Oo][Tt][Oo]\s+' + condLabel + '\b')
      //      — backslashes eaten by RegExp string constructor
      if (new RegExp('^\\s+[Gg][Oo][Tt][Oo]\\s+' + condLabel + '\\b').test(tac[j])) {
        backEdgeIdx = j; break;
      }
    }
    if (backEdgeIdx < 0) continue;

    let bodyStart = exitBranchIdx + 1;
    // FIX: was /^Ld+:/ — missing backslash
    while (bodyStart < backEdgeIdx && /^L\d+:/.test(tac[bodyStart])) bodyStart++;

    const afterIdx = tac.findIndex((l, idx) => idx > backEdgeIdx && l.trim() === afterLabel + ':');

    const body = [];
    for (let j = bodyStart; j < backEdgeIdx; j++) {
      if (!/^L\d+:/.test(tac[j])) body.push({ idx: j, line: tac[j] });
    }

    regions.push({
      condIdx: i, ifNotIdx: exitBranchIdx, condLabel, afterLabel, cond,
      bodyStart, backEdgeIdx, afterIdx, body
    });
  }
  return regions;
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
          result.push(rebuild(`${lhs} = ${folded}`) + `  ; folded: ${a.trim()} ${op} ${b.trim()}`);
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
    const defs = {};
    const uses = new Set();

    tac.forEach((line, i) => {
      const { norm } = jimpleNorm(line);

      // ── Track definitions: ANY variable on LHS of a plain assignment ──────
      // Skip control-flow / call lines that aren't real assignments
      if (!/^\s*(ENTER|EXIT|RETURN|GOTO|IF|PARAM|CALL|THROW|SWITCH|CASE|DEFAULT)/.test(norm.trim())) {
        const def = norm.match(/^\s+(\w+)\s*=(?!=)/);   // = but not ==
        if (def) defs[def[1]] = i;
      }

      // ── Track uses: every identifier on the RHS ───────────────────────────
      // Strip the "dest =" prefix so the LHS name doesn't count as a use
      const rhs = norm.replace(/^\s+\w[\w.\[\]]*\s*=(?!=)\s*/, '');
      (rhs.match(/\b[a-zA-Z_]\w*\b/g) || []).forEach(v => uses.add(v));

      // Also capture variables inside array-write LHS:  a[i] = ...  → 'a' and 'i' are used
      const arrayLhs = norm.match(/^\s+(\w+)\[(\w+)\]\s*=/);
      if (arrayLhs) { uses.add(arrayLhs[1]); uses.add(arrayLhs[2]); }
    });

    const deadVars = new Set(Object.keys(defs).filter(v => !uses.has(v)));
    const deadIdxSet = new Set([...deadVars].map(v => defs[v]));
    const changed = [...deadIdxSet];
    const result = tac.map((line, i) =>
      deadIdxSet.has(i) ? `; [DEAD] ${line.trim()}` : line
    );

    return {
      optimized: result,
      changed,
      description: 'Remove assignments to variables whose values are never subsequently used.'
    };
  },
  'function-inlining': (tac) => {
    // ── Step 1: Build a map of function bodies ──────────────────────────────
    // For each function, store: { params: string[], body: string[] }
    // "body" excludes the ENTER/EXIT/PARAM header lines.
    const funcs = {};
    let cur = null;
    for (const line of tac) {
      const enterM = line.match(/^ENTER\s+(\w+)/);
      if (enterM) { cur = enterM[1]; funcs[cur] = { params: [], body: [] }; continue; }
      if (/^EXIT/.test(line)) { cur = null; continue; }
      if (!cur) continue;
      // The first PARAM line in the function declarates formal param names
      const paramDecl = line.match(/^\s+PARAM\s+(.+)$/);
      if (paramDecl && funcs[cur].body.length === 0) {
        // This is the formal parameter list (e.g. "PARAM a, b")
        funcs[cur].params = paramDecl[1].split(',').map(s => s.trim());
      } else {
        funcs[cur].body.push(line);
      }
    }

    // ── Step 2: Rebuild TAC, replacing eligible CALL sites ──────────────────
    const changed = [];
    const result = [];
    let inlineSeq = 0; // sequence counter to avoid temp-name collisions

    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];

      // Match call pattern:  "  dest = CALL funcName"
      const callM = line.match(/^\s+(\w+)\s*=\s*CALL\s+(\w+)\s*$/);
      if (!callM) { result.push(line); continue; }

      const dest = callM[1];
      const fname = callM[2];
      const funcDef = funcs[fname];

      // Only inline if: function is known, body is 5 lines or fewer, has params or not
      if (!funcDef || funcDef.body.length > 5) { result.push(line); continue; }

      // Find the PARAM line immediately before this CALL (the actual arguments)
      let actuals = [];
      if (i > 0) {
        const prevParamM = tac[i - 1]?.match(/^\s+PARAM\s+(.+)$/);
        if (prevParamM) {
          actuals = prevParamM[1].split(',').map(s => s.trim());
          // Remove the PARAM line we already pushed
          result.pop();
        }
      }

      // Build substitution map: formal param name → actual argument
      const subst = {};
      funcDef.params.forEach((p, idx) => {
        subst[p] = actuals[idx] !== undefined ? actuals[idx] : p;
      });

      // Assign unique suffix to avoid temp variable collisions across inline sites
      inlineSeq++;
      const suffix = `_i${inlineSeq}`;

      // ── Step 3: Emit the inlined body ─────────────────────────────────────
      result.push(`  ; === inlined: ${fname}(${actuals.join(', ')}) ===`);

      // First, emit argument bindings  (only if there are named params to bind)
      funcDef.params.forEach((p, idx) => {
        const actual = actuals[idx] !== undefined ? actuals[idx] : '?';
        if (actual !== p) {                // skip trivial self-assignments
          result.push(`  ${p}${suffix} = ${actual}  ; arg bind`);
        }
      });

      for (const bodyLine of funcDef.body) {
        // Apply substitutions: replace formal names and rename temps
        let out = bodyLine;

        // 1. Replace formal param names with their inlined-scoped copies
        for (const [formal, _] of Object.entries(subst)) {
          out = out.replace(new RegExp(`\\b${formal}\\b`, 'g'), `${formal}${suffix}`);
        }

        // 2. Rename all internal temps tN → tN_iM to avoid collisions
        out = out.replace(/\bt(\d+)\b/g, `t$1${suffix}`);

        // 3. Replace the inlined-scope formal copies with the actual values
        for (const [formal, actual] of Object.entries(subst)) {
          out = out.replace(new RegExp(`\\b${formal}${suffix}\\b`, 'g'), actual);
        }

        // 4. Convert RETURN <val> → dest = <val>  (do NOT emit a RETURN)
        const retM = out.match(/^\s+RETURN\s+(.+)$/);
        if (retM) {
          result.push(`  ${dest} = ${retM[1].trim()}  ; inlined return`);
          continue;
        }
        // Bare RETURN (void function) — just skip it inside inlined body
        if (/^\s+RETURN\s*$/.test(out)) continue;

        result.push(out + `  ; inlined`);
      }

      result.push(`  ; === end inline: ${fname} ===`);
      changed.push(i);
    }

    return {
      optimized: result,
      changed,
      description: 'Replace a function call with the function body directly, substituting actual arguments for formal parameters and eliminating call overhead.'
    };
  },

  'function-cloning': (tac) => {
    // Find the first CALL site that is preceded by a PARAM with at least one constant arg.
    // Produce a "specialised" clone comment and redirect the call to it.
    const changed = []; const result = [];
    let cloneEmitted = false;
    // Build function body map (same logic as inlining)
    const funcs = {}; let cur = null;
    for (const line of tac) {
      const em = line.match(/^ENTER\s+(\w+)/);
      if (em) { cur = em[1]; funcs[cur] = { params: [], body: [] }; continue; }
      if (/^EXIT/.test(line)) { cur = null; continue; }
      if (!cur) continue;
      const pd = line.match(/^\s+PARAM\s+(.+)$/);
      if (pd && funcs[cur].body.length === 0) funcs[cur].params = pd[1].split(',').map(s => s.trim());
      else funcs[cur].body.push(line);
    }
    for (let i = 0; i < tac.length; i++) {
      const line = tac[i];
      const callM = line.match(/^\s+(\w+)\s*=\s*CALL\s+(\w+)\s*$/);
      if (callM && !cloneEmitted) {
        // look for preceding PARAM line
        const prevParam = tac[i - 1]?.match(/^\s+PARAM\s+(.+)$/);
        if (prevParam && funcs[callM[2]]) {
          const actuals = prevParam[1].split(',').map(s => s.trim());
          // Check if at least one arg is a constant
          const constArgs = actuals.filter(a => /^-?\d/.test(a));
          if (constArgs.length > 0) {
            const cloneName = `${callM[2]}_clone_${constArgs[0].replace(/[^\w]/g, '')}`;
            const fdef = funcs[callM[2]];
            // Emit the specialised clone function
            result.push(`; === specialised clone: ${cloneName} ===`);
            result.push(`ENTER ${cloneName}`);
            const freeParams = fdef.params.filter((_, idx) => !/^-?\d/.test(actuals[idx]));
            if (freeParams.length) result.push(`  PARAM ${freeParams.join(', ')}`);
            // Substitute constant args into body
            for (const bodyLine of fdef.body) {
              let out = bodyLine;
              fdef.params.forEach((p, idx) => {
                if (/^-?\d/.test(actuals[idx])) {
                  out = out.replace(new RegExp(`\\b${p}\\b`, 'g'), actuals[idx]);
                }
              });
              result.push(out + '  ; specialized');
            }
            result.push(`EXIT ${cloneName}`);
            result.push(`; === end clone ===`);
            // Replace the original PARAM+CALL with a call to the clone
            result.pop(); // remove the PARAM line already pushed
            result.pop(); // (nothing to remove for ENTER block above)
            // Actually just replace the CALL line properly
            result.push(tac[i - 1]); // the PARAM line
            result.push(`  ${callM[1]} = CALL ${cloneName}  ; function-cloning`);
            changed.push(i); cloneEmitted = true;
            continue;
          }
        }
      }
      result.push(line);
    }
    return { optimized: result, changed, description: 'Create specialised copies of functions for specific constant argument values, enabling further optimisation.' };
  },
  'licm': (tac) => {
    const changed = []; const result = [];
    const loops = parseLoopRegions(tac);
    if (loops.length === 0) return {
      optimized: [...tac], changed,
      description: 'Move loop-invariant computations outside the loop body so they execute only once.'
    };

    // For each loop, determine which vars are written inside it
    const hoisted = new Map(); // tac-idx → hoisted line
    for (const loop of loops) {
      const loopWritten = new Set();
      for (const { line } of loop.body) {
        const d = line.match(/^\s+(\w+)\s*=/);
        if (d) loopWritten.add(d[1]);
      }
      // Also add the condition temp as "written by the loop header"
      // so we don't hoist the condition evaluation itself
      for (let k = loop.condIdx; k <= loop.ifNotIdx; k++) {
        const d = tac[k].match(/^\s+(\w+)\s*=/);
        if (d) loopWritten.add(d[1]);
      }
      for (const { idx, line } of loop.body) {
        const def = line.match(/^\s+(\w+)\s*=\s*(.+)$/);
        if (!def) continue;
        if (/CALL|PARAM|IF|GOTO/.test(def[2])) continue;
        const usedVars = (def[2].match(/\b[a-zA-Z_]\w*\b/g) || []).filter(v => isNaN(v));
        if (usedVars.every(v => !loopWritten.has(v))) {
          hoisted.set(idx, { line: line.trimEnd() + '  ; [LICM] hoisted', condIdx: loop.condIdx });
          changed.push(idx);
        }
      }
    }

    const injectedAt = new Set();
    for (let i = 0; i < tac.length; i++) {
      const loopsHere = loops.filter(l => l.condIdx === i);
      for (const loop of loopsHere) {
        if (!injectedAt.has(i)) {
          for (const [idx, { line, condIdx }] of hoisted) {
            if (condIdx === i) result.push(line);
          }
          injectedAt.add(i);
        }
      }
      if (hoisted.has(i)) result.push(`; [LICM: moved out] ${tac[i].trim()}`);
      else result.push(tac[i]);
    }
    return { optimized: result, changed, description: 'Move loop-invariant computations outside the loop body so they execute only once.' };
  },

  'induction-var': (tac) => {
    const changed = []; const result = [];
    const loops = parseLoopRegions(tac);
    // Build set of lines that are inside some loop body
    const insideLoop = new Set();
    for (const loop of loops) for (const { idx } of loop.body) insideLoop.add(idx);

    // First pass: collect all induction variables (self-increment inside a loop)
    const inductionVars = {};
    for (const loop of loops) {
      for (const { line } of loop.body) {
        const m = line.match(/^\s+(\w+)\s*=\s*(\w+)\s*([+-])\s*(\d+)\s*$/);
        if (m && m[1] === m[2]) inductionVars[m[1]] = parseInt(m[4]) * (m[3] === '-' ? -1 : 1);
      }
    }

    const skip = new Set();
    for (let i = 0; i < tac.length; i++) {
      if (skip.has(i)) { continue; }
      const line = tac[i];
      const incM = line.match(/^\s+(\w+)\s*=\s*(\w+)\s*([+-])\s*(\d+)\s*$/);
      if (incM && incM[1] === incM[2] && inductionVars[incM[1]] !== undefined && insideLoop.has(i)) {
        const iv = incM[1], step = inductionVars[iv];
        result.push(line + `  ; induction var ${iv}, step=${step}`);
        // Look ahead for  t = iv * stride  on the next body line
        if (i + 1 < tac.length) {
          const depM = tac[i + 1].match(new RegExp(`^\\s+(\\w+)\\s*=\\s*${iv}\\s*\\*\\s*(\\d+)\\s*$`));
          if (depM && insideLoop.has(i + 1)) {
            const [, dv, stride] = depM;
            result.push(`  ${dv} = ${dv} + ${parseInt(stride) * Math.abs(step)}  ; IVE: ${dv}=${iv}*${stride} → additive`);
            changed.push(i + 1); skip.add(i + 1);
          }
        }
        continue;
      }
      result.push(line);
    }
    return { optimized: result, changed, description: 'Eliminate derived induction variables (e.g., t = i*stride → replace with additive updates).' };
  },

  'strength-reduction-loops': (tac) => {
    const changed = [];
    const result = [...tac];
    const loops = parseLoopRegions(tac);
    let offset = 0; // track index shifts from splices

    for (const loop of loops) {
      const bodyIdxs = loop.body.map(b => b.idx + offset);
      for (let bi = 0; bi < loop.body.length; bi++) {
        const actualIdx = bodyIdxs[bi];
        const m = result[actualIdx].match(/^(\s+)(\w+)\s*=\s*(\w+)\s*\*\s*(\d+)\s*$/);
        if (!m) continue;
        const [, indent, tmp, loopVar, cStr] = m;
        const C = parseInt(cStr);
        // Only do SR if loopVar is an induction variable inside this loop
        const isIV = loop.body.some(b => {
          const iv = b.line.match(/^\s+(\w+)\s*=\s*(\w+)\s*[+-]\s*\d+\s*$/);
          return iv && iv[1] === loopVar && iv[2] === loopVar;
        });
        if (!isIV) continue;
        // Insert  `tmp = 0`  before the loop's condLabel
        const insertAt = loop.condIdx + offset;
        result.splice(insertAt, 0, `${indent}${tmp} = 0  ; [SR init] before loop`);
        offset++;
        // Replace  `tmp = loopVar * C`  with  `tmp = tmp + C`  (index shifted by offset)
        const newBodyIdx = actualIdx + 1; // +1 because splice shifted everything
        result[newBodyIdx] = `${indent}${tmp} = ${tmp} + ${C}  ; [SR] ${loopVar}*${C} → ${tmp}+=${C}`;
        changed.push(newBodyIdx);
      }
    }
    return { optimized: result, changed, description: 'Replace multiplications inside loops (i * stride) with cheaper additions (stride-based accumulation).' };
  },

  'loop-unrolling': (tac) => {
    const changed = []; const result = [];
    const loops = parseLoopRegions(tac);
    if (loops.length === 0) {
      return {
        optimized: [...tac, '  ; (no loop found to unroll)'], changed,
        description: 'Replicate the loop body to reduce branch overhead.'
      };
    }
    const loop = loops[0]; // unroll the first loop
    const bodyLines = loop.body.map(b => b.line);
    for (let i = 0; i < tac.length; i++) {
      result.push(tac[i]);
      if (i === loop.backEdgeIdx && bodyLines.length > 0 && bodyLines.length <= 8) {
        result.push(`  ; === UNROLLED ITERATION 2 (factor-2 unroll) ===`);
        for (const b of bodyLines) { result.push(b + `  ; unrolled`); changed.push(result.length - 1); }
      }
    }
    return { optimized: result, changed, description: 'Replicate the loop body to reduce branch overhead. For small loops, may eliminate the loop entirely.' };
  },

  'loop-peeling': (tac) => {
    const changed = [];
    const loops = parseLoopRegions(tac);

    if (loops.length === 0) {
      return {
        optimized: [...tac, '  ; (no loop found to peel)'],
        changed,
        description: 'Execute the first loop iteration before the loop, allowing more optimizations inside the main loop.'
      };
    }

    const loop = loops[0];

    // ── Collect every line between IF NOT and back-edge (includes inner labels) ──
    const fullBody = [];
    for (let i = loop.ifNotIdx + 1; i < loop.backEdgeIdx; i++) {
      fullBody.push(tac[i]);
    }

    // ── Build rename map for every inner label  L4 → L4_p, L5 → L5_p ──────────
    // These are labels that appear as  "L4:"  INSIDE the body
    const rename = {};
    for (const line of fullBody) {
      const m = line.trim().match(/^(L\d+):$/);
      if (m) rename[m[1]] = m[1] + '_p';
    }

    // Also rename any label referenced in GOTO / IF NOT ... GOTO inside the body
    for (const line of fullBody) {
      const gotoM = line.match(/GOTO\s+(L\d+)/g);
      if (gotoM) {
        for (const g of gotoM) {
          const lbl = g.replace('GOTO', '').trim();
          // Only rename labels that belong to THIS loop's body, not the exit label
          if (lbl !== loop.afterLabel && !rename[lbl]) rename[lbl] = lbl + '_p';
        }
      }
    }

    function renameLine(line) {
      let out = line;
      for (const [orig, rep] of Object.entries(rename)) {
        out = out.replace(new RegExp(`\\b${orig}\\b`, 'g'), rep);
      }
      return out;
    }

    // ── Build the result ─────────────────────────────────────────────────────────
    const result = [];

    for (let i = 0; i < tac.length; i++) {
      // Inject peeled copy just BEFORE the loop's condLabel line
      if (i === loop.condIdx) {
        result.push(`  ; === PEELED FIRST ITERATION ===`);

        for (const line of fullBody) {
          const renamed = renameLine(line);
          const isLabel = /^L\d+/.test(renamed.trim());
          if (isLabel) {
            result.push(renamed);              // label lines: no "; peeled" suffix
          } else {
            result.push(renamed + `  ; peeled`);
            changed.push(result.length - 1);
          }
        }

        result.push(`  ; === END PEELED ITERATION ===`);
        result.push(`  ; === MAIN LOOP (remaining iterations) ===`);
      }

      // Always emit the original line (main loop stays intact)
      result.push(tac[i]);
    }

    return {
      optimized: result,
      changed,
      description: 'Execute the first loop iteration before the loop, allowing more optimizations inside the main loop.'
    };
  },

  'loop-fusion': (tac) => {
    const changed = [];
    const loops = parseLoopRegions(tac);   // now returns correct results

    if (loops.length < 2) {
      return {
        optimized: [...tac, '  ; (need 2+ loops to fuse)'],
        changed,
        description: 'Combine two adjacent loops with identical iteration spaces into a single loop, reducing loop overhead.'
      };
    }

    function isFusable(l1, l2) {
      if (l1.afterIdx < 0 || l2.condIdx < 0) return false;
      for (let i = l1.afterIdx + 1; i < l2.condIdx; i++) {
        const t = tac[i].trim();
        if (!t) continue;
        if (/^[A-Za-z_]\w*\s*=\s*[^=]/.test(t)) continue;  // allow re-inits like i = 0
        return false;
      }
      return true;
    }

    let fusedPair = null;
    for (let a = 0; a < loops.length - 1; a++) {
      if (isFusable(loops[a], loops[a + 1])) { fusedPair = [loops[a], loops[a + 1]]; break; }
    }

    if (!fusedPair) {
      return {
        optimized: [...tac, '  ; (loops are not adjacent/fusable)'],
        changed,
        description: 'Combine two adjacent loops with identical iteration spaces into a single loop, reducing loop overhead.'
      };
    }

    const [l1, l2] = fusedPair;

    function bodyLines(loop) {
      const lines = [];
      for (let i = loop.ifNotIdx + 1; i < loop.backEdgeIdx; i++) {
        const t = tac[i].trim();
        if (!t || /^L\d+:/.test(t)) continue;
        lines.push(tac[i]);
      }
      return lines;
    }

    const body1 = bodyLines(l1);
    const body2 = bodyLines(l2);

    // Find the shared increment (e.g. i = i + 1)
    const sharedIV = (() => {
      for (let i = body1.length - 1; i >= 0; i--)
        if (/^\s+\w+\s*=\s*\w+\s*[+-]\s*\d+/.test(body1[i])) return body1[i];
      return null;
    })();

    // Strip duplicate increment from loop 2
    const body2NoIncr = sharedIV
      ? body2.filter(l => l.trim() !== sharedIV.trim())
      : body2;

    const replaceStart = l1.condIdx;
    const replaceEnd = l2.afterIdx >= 0 ? l2.afterIdx : l2.backEdgeIdx + 1;

    const result = [];
    for (let i = 0; i < tac.length; i++) {
      if (i === replaceStart) {
        result.push(`  ; === FUSED LOOP (loop 1 + loop 2) ===`);
        result.push(`${l1.condLabel}:`);
        for (let k = l1.condIdx + 1; k < l1.ifNotIdx; k++) result.push(tac[k]);  // re-emit temp-cond lines
        result.push(`  IF NOT ${l1.cond} GOTO ${l2.afterLabel}`);
        result.push(`  ; -- body from loop 1 --`);
        for (const b of body1) {
          if (sharedIV && b.trim() === sharedIV.trim()) continue;  // skip, emitted once below
          result.push(b + `  ; fused`); changed.push(result.length - 1);
        }
        result.push(`  ; -- body from loop 2 --`);
        for (const b of body2NoIncr) {
          result.push(b + `  ; fused`); changed.push(result.length - 1);
        }
        if (sharedIV) result.push(sharedIV + `  ; shared increment`);
        result.push(`  GOTO ${l1.condLabel}`);
        result.push(`${l2.afterLabel}:`);
        result.push(`  ; === END FUSED LOOP ===`);
        i = replaceEnd;
      } else {
        result.push(tac[i]);
      }
    }

    return {
      optimized: result, changed,
      description: 'Combine two adjacent loops with identical iteration spaces into a single loop, reducing loop overhead.'
    };
  },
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

app.listen(PORT, () => console.log(`\n Mars-Compiler running at http://localhost:${PORT}\n`));
