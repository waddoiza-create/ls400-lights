/* lsvm.js - LS400 light scripts
   One small language, two outputs:
     - bytecode for the pattern engine in the ESP32 sketch (script_vm.h runs it)
     - plain JavaScript, so the control page can preview a script at full speed
   A script is a small part of JavaScript: numbers, arrays of numbers, functions, if / for / while.
   The language is described in modes/README.md. Works in the browser (window.LSVM) and in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LSVM = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const FORMAT = 1;
// Limits shared with script_vm.h. Change both together.
const LIM = { file: 12288, globals: 256, consts: 256, funcs: 32, locals: 64, params: 16, pool: 6144,
              stack: 256, frames: 24, name: 24, id: 20 };
const STEPS = 1000000;      // preview runaway guard: loop passes + calls per frame
const NLEDS = 954;

// Built-in functions: [name, fewest args, most args, defaults for left-out args]. The order is the
// native id in the bytecode; script_vm.h has the same list. Only ever add to the end.
const NATIVES = [
  ['sin', 1, 1], ['cos', 1, 1], ['tan', 1, 1], ['asin', 1, 1], ['acos', 1, 1], ['atan', 1, 1], ['atan2', 2, 2],
  ['sqrt', 1, 1], ['abs', 1, 1], ['floor', 1, 1], ['ceil', 1, 1], ['round', 1, 1], ['trunc', 1, 1],
  ['fract', 1, 1], ['sign', 1, 1], ['min', 1, 8], ['max', 1, 8], ['pow', 2, 2], ['exp', 1, 1], ['log', 1, 1],
  ['log2', 1, 1], ['hypot', 2, 3], ['clamp', 1, 3, [0, 0, 1]], ['mix', 3, 3], ['smoothstep', 3, 3], ['mod', 2, 2],
  ['wave', 1, 1], ['triangle', 1, 1], ['square', 1, 2, [0, 0.5]], ['time', 1, 1], ['random', 0, 1, [1]],
  ['noise', 1, 3, [0, 0, 0]], ['hsv', 3, 3], ['rgb', 3, 3], ['now', 0, 0],
  ['panel', 1, 1], ['row', 1, 1], ['col', 1, 1], ['pcol', 1, 1], ['pcols', 1, 1], ['band', 1, 1], ['side', 1, 1],
  ['outward', 1, 1], ['ring', 1, 1], ['px', 1, 1], ['py', 1, 1], ['mapx', 1, 1], ['mapping', 0, 0],
  ['rpm', 0, 0], ['throttle', 0, 0], ['brake', 0, 0], ['left', 0, 0], ['right', 0, 0], ['hazard', 0, 0],
  ['lights', 0, 0], ['reverse', 0, 0], ['blink', 0, 0], ['pop', 0, 0],
];
const NAT = {};
NATIVES.forEach((n, id) => { NAT[n[0]] = { id, min: n[1], max: n[2], def: n[3] }; });
const ALIAS = { frac: 'fract', lerp: 'mix', perlin: 'noise' };
const MATH_FN = { sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1, atan2: 1, sqrt: 1, abs: 1, floor: 1, ceil: 1,
                  round: 1, trunc: 1, sign: 1, min: 1, max: 1, pow: 1, exp: 1, log: 1, log2: 1, hypot: 1, random: 1 };
const MATH_K = { PI: Math.PI, E: Math.E, SQRT2: Math.SQRT2, SQRT1_2: Math.SQRT1_2, LN2: Math.LN2, LN10: Math.LN10 };
const CONSTS = { PI: Math.PI, TAU: 2 * Math.PI, E: Math.E, pixelCount: NLEDS, IDLE: 700, REDLINE: 6000, LIMITER: 7500,
                 Infinity: Infinity, NaN: NaN };

const OP = { PUSHK: 1, PUSH0: 2, PUSH1: 3, LDG: 4, STG: 5, LDL: 6, STL: 7, POP: 8, DUP: 9, DUP2: 10,
  ADD: 11, SUB: 12, MUL: 13, DIV: 14, MOD: 15, POW: 16, NEG: 17, NOT: 18, BNOT: 19,
  LT: 20, LE: 21, GT: 22, GE: 23, EQ: 24, NE: 25, BAND: 26, BOR: 27, BXOR: 28, SHL: 29, SHR: 30, USHR: 31,
  JMP: 32, JZ: 33, JNZ: 34, CALL: 35, NCALL: 36, RET: 37, RET0: 38, AGET: 39, ASET: 40, ANEW: 41, ALEN: 42 };
const BINOP = { '+': OP.ADD, '-': OP.SUB, '*': OP.MUL, '/': OP.DIV, '%': OP.MOD, '**': OP.POW, '<': OP.LT, '<=': OP.LE,
  '>': OP.GT, '>=': OP.GE, '==': OP.EQ, '!=': OP.NE, '===': OP.EQ, '!==': OP.NE, '&': OP.BAND, '|': OP.BOR,
  '^': OP.BXOR, '<<': OP.SHL, '>>': OP.SHR, '>>>': OP.USHR };

class ScriptError extends Error { constructor(msg, line) { super(line ? `line ${line}: ${msg}` : msg); this.line = line; this.short = msg; } }
const fail = (msg, line) => { throw new ScriptError(msg, line); };

// ============================== reading the text ==============================
const P4 = ['>>>='], P3 = ['===', '!==', '>>>', '<<=', '>>=', '**='],
      P2 = ['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**', '=>', '??'];
function lex(src) {
  const T = []; let i = 0, line = 1, nl = false;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; nl = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\uFEFF' || c === '\u00A0') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2); if (e < 0) fail('a /* comment is never closed', line);
      for (let k = i; k < e; k++) if (src[k] === '\n') { line++; nl = true; }
      i = e + 2; continue;
    }
    const m = /^(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(src.slice(i, i + 40));
    if (m && (c !== '.' || /\d/.test(src[i + 1]))) {
      T.push({ t: 'num', v: Number(m[0]), s: m[0], line, nl }); i += m[0].length; nl = false;
      if (/[A-Za-z_$]/.test(src[i] || '')) fail(`"${m[0]}${src[i]}" isn't a number`, line);
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1; while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
      T.push({ t: 'id', v: src.slice(i, j), line, nl }); i = j; nl = false; continue;
    }
    if (c === '"' || c === "'" || c === '`') fail('text in quotes isn\'t supported; scripts only work with numbers', line);
    let p = null;
    for (const L of [P4, P3, P2]) { const s = src.substr(i, L[0].length); if (L.includes(s)) { p = s; break; } }
    if (!p) { if ('+-*/%<>=!&|^~?:;,.()[]{}'.includes(c)) p = c; else fail(`unexpected character "${c}"`, line); }
    T.push({ t: 'p', v: p, line, nl }); i += p.length; nl = false;
  }
  T.push({ t: 'eof', v: 'end of the script', line, nl: true });
  return T;
}

const KW = new Set(['var', 'let', 'const', 'function', 'if', 'else', 'for', 'while', 'do', 'break', 'continue', 'return',
  'new', 'export', 'true', 'false', 'typeof', 'in', 'of', 'switch', 'case', 'default', 'class', 'this', 'null',
  'undefined', 'try', 'catch', 'throw', 'delete', 'void', 'instanceof', 'yield', 'async', 'await', 'import']);
const BIN = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '===': 6, '!==': 6, '<': 7, '<=': 7, '>': 7,
  '>=': 7, '<<': 8, '>>': 8, '>>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10, '**': 11 };
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=', '**=']);

function parse(src) {
  const T = lex(src); let k = 0;
  const peek = () => T[k], next = () => T[k++];
  const is = v => T[k].t === 'p' && T[k].v === v;
  const isKw = v => T[k].t === 'id' && T[k].v === v;
  const bad = (msg, tok = T[k]) => fail(msg, tok.line);
  const found = () => T[k].t === 'eof' ? 'the end of the script' : `"${T[k].v}"`;
  const expect = v => { if (!is(v)) bad(`expected "${v}" but found ${found()}`); return next(); };
  const semi = () => {
    if (is(';')) { next(); return; }
    if (is('}') || T[k].t === 'eof' || T[k].nl) return;
    bad(`expected ";" or a new line but found ${found()}`);
  };
  const ident = () => {
    const t = peek();
    if (t.t !== 'id') bad(`expected a name but found ${found()}`);
    if (KW.has(t.v)) bad(`"${t.v}" can't be used as a name`);
    next(); return t.v;
  };
  const target = e => { if (e.k !== 'id' && e.k !== 'idx') bad('can only change a variable or an array element'); return e; };

  function expr() { return assign(); }
  function assign() {
    const line = peek().line, left = cond();
    if (peek().t === 'p' && ASSIGN.has(peek().v)) {
      const op = next().v; target(left);
      return { k: 'assign', op, target: left, value: assign(), line };
    }
    if (is('=>')) bad('arrow functions aren\'t supported; declare a function at the top level instead');
    return left;
  }
  function cond() {
    const test = bin(1);
    if (is('?')) { const line = next().line, a = assign(); expect(':'); return { k: 'cond', test, a, b: assign(), line }; }
    if (is('??')) bad('?? isn\'t supported');
    return test;
  }
  function bin(min) {
    let left = unary();
    for (;;) {
      const t = peek(); if (t.t !== 'p') break;
      const p = BIN[t.v]; if (!p || p < min) break;
      next();
      if (t.v === '**' && left.k === 'un' && !left.paren) bad('write (-a) ** 2 or -(a ** 2), with brackets, as JavaScript requires', t);
      const right = t.v === '**' ? bin(p) : bin(p + 1);
      left = { k: (t.v === '&&' || t.v === '||') ? 'logic' : 'bin', op: t.v, l: left, r: right, line: t.line };
    }
    return left;
  }
  function unary() {
    const t = peek();
    if (t.t === 'p' && (t.v === '!' || t.v === '-' || t.v === '+' || t.v === '~')) { next(); return { k: 'un', op: t.v, a: unary(), line: t.line }; }
    if (t.t === 'p' && (t.v === '++' || t.v === '--')) { next(); return { k: 'upd', op: t.v, pre: true, target: target(unary()), line: t.line }; }
    if (t.t === 'id' && t.v === 'new') {
      next(); const name = ident();
      if (!/^(Array|Float32Array|Float64Array|Int32Array|Uint8Array|Int16Array|Uint16Array|Int8Array)$/.test(name)) bad(`new ${name} isn't supported; use array(n) for a list of numbers`, t);
      expect('('); const n = expr(); expect(')');
      return { k: 'call', name: 'array', args: [n], line: t.line };
    }
    if (t.t === 'id' && (t.v === 'typeof' || t.v === 'delete' || t.v === 'void')) bad(`"${t.v}" isn't supported`);
    return postfix();
  }
  function postfix() {
    let e = primary();
    for (;;) {
      const t = peek(); if (t.t !== 'p') break;
      if (t.v === '(') {
        if (e.k !== 'id' && e.k !== 'math') bad('only named functions can be called', t);
        next(); const args = [];
        if (!is(')')) { do { args.push(assign()); } while (is(',') && next() && !is(')')); }
        expect(')');
        e = { k: 'call', name: e.k === 'math' ? e.fn : e.name, args, line: t.line };
        continue;
      }
      if (t.v === '[') { if (e.k === 'math') bad('Math functions must be called', t); next(); const i = expr(); expect(']'); e = { k: 'idx', obj: e, i, line: t.line }; continue; }
      if (t.v === '.') {
        next(); const nt = peek(); if (nt.t !== 'id') bad(`expected a name after "." but found ${found()}`); next();
        if (e.k === 'id' && e.name === 'Math') {
          if (nt.v in MATH_K) { e = { k: 'num', v: MATH_K[nt.v], line: nt.line }; continue; }
          if (MATH_FN[nt.v]) { e = { k: 'math', fn: nt.v, line: nt.line }; continue; }
          bad(`Math.${nt.v} isn't supported`, nt);
        }
        if (nt.v === 'length') { e = { k: 'len', obj: e, line: t.line }; continue; }
        bad(`".${nt.v}" isn't supported; only .length on arrays and Math functions`, nt);
      }
      if ((t.v === '++' || t.v === '--') && !t.nl) { next(); e = { k: 'upd', op: t.v, pre: false, target: target(e), line: t.line }; continue; }
      break;
    }
    if (e.k === 'math') bad(`Math.${e.fn} must be called, like Math.${e.fn}(x)`);
    return e;
  }
  function primary() {
    const t = peek();
    if (t.t === 'num') { next(); return { k: 'num', v: t.v, line: t.line }; }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') { next(); return { k: 'num', v: t.v === 'true' ? 1 : 0, line: t.line }; }
      if (t.v === 'null' || t.v === 'undefined') { next(); return { k: 'num', v: 0, line: t.line }; }
      if (t.v === 'this') bad('"this" isn\'t supported');
      return { k: 'id', name: ident(), line: t.line };
    }
    if (is('(')) { next(); const e = expr(); if (is(',')) bad('the comma operator isn\'t supported'); expect(')'); return Object.assign({}, e, { paren: true }); }
    if (is('[')) {
      next(); const elems = [];
      while (!is(']')) { elems.push(assign()); if (!is(',')) break; next(); }
      expect(']'); return { k: 'arr', elems, line: t.line };
    }
    if (is('{')) bad('objects aren\'t supported; use arrays or separate variables');
    bad(`unexpected ${found()}`);
  }

  function block() {
    const line = expect('{').line, body = [];
    while (!is('}')) { if (peek().t === 'eof') bad('a "{" is never closed', { line }); body.push(statement(false)); }
    next(); return { k: 'block', body, line };
  }
  function decl() {
    const kind = next().v, decls = [];
    do {
      const line = peek().line;
      if (is('[') || is('{')) bad('destructuring isn\'t supported');
      const name = ident(); let init = null;
      if (is('=')) { next(); init = assign(); } else if (kind === 'const' && !isKw('of') && !isKw('in')) bad(`const ${name} needs a value`);
      decls.push({ name, init, line });
    } while (is(',') && next());
    return { k: 'var', kind, decls, line: decls[0].line };
  }
  function func() {
    const line = next().line, name = ident(), params = [];
    expect('(');
    if (!is(')')) { do { params.push(ident()); if (is('=')) bad('default values for parameters aren\'t supported'); } while (is(',') && next()); }
    expect(')');
    return { k: 'func', name, params, body: block(), line };
  }
  function statement(top) {
    const t = peek();
    if (t.t === 'p' && t.v === '{') return block();
    if (t.t === 'p' && t.v === ';') { next(); return { k: 'empty' }; }
    if (t.t === 'id') {
      switch (t.v) {
        case 'export': next(); return statement(top);
        case 'var': case 'let': case 'const': { const d = decl(); semi(); return d; }
        case 'function': if (!top) bad('declare functions at the top level of the script, not inside other code'); return func();
        case 'if': {
          next(); expect('('); const test = expr(); expect(')');
          const a = statement(false); let b = null;
          if (isKw('else')) { next(); b = statement(false); }
          return { k: 'if', test, a, b, line: t.line };
        }
        case 'for': {
          next(); expect('('); let init = null;
          if (!is(';')) {
            if (isKw('var') || isKw('let') || isKw('const')) init = decl();
            else init = { k: 'expr', e: expr(), line: t.line };
          }
          if (isKw('of') || isKw('in')) bad('for...of and for...in aren\'t supported; use for (let i = 0; i < n; i++)');
          expect(';'); const test = is(';') ? null : expr(); expect(';');
          const update = is(')') ? null : expr(); expect(')');
          return { k: 'for', init, test, update, body: statement(false), line: t.line };
        }
        case 'while': { next(); expect('('); const test = expr(); expect(')'); return { k: 'while', test, body: statement(false), line: t.line }; }
        case 'do': {
          next(); const body = statement(false);
          if (!isKw('while')) bad(`expected "while" after the do block but found ${found()}`);
          next(); expect('('); const test = expr(); expect(')'); if (is(';')) next();
          return { k: 'do', test, body, line: t.line };
        }
        case 'break': case 'continue': next(); semi(); return { k: t.v, line: t.line };
        case 'return': {
          next(); let a = null;
          if (!is(';') && !is('}') && peek().t !== 'eof' && !peek().nl) a = expr();
          semi(); return { k: 'return', a, line: t.line };
        }
        case 'else': bad('"else" without an "if" before it');
        case 'switch': bad('switch isn\'t supported; use if / else if');
        case 'class': case 'try': case 'throw': case 'import': case 'async': bad(`"${t.v}" isn't supported`);
      }
    }
    const e = expr(); semi(); return { k: 'expr', e, line: t.line };
  }

  const prog = { funcs: [], init: [] };
  while (peek().t !== 'eof') { const s = statement(true); if (s.k === 'func') prog.funcs.push(s); else prog.init.push(s); }
  return prog;
}

// ============================== names ==============================
function eachStmt(list, fn) {           // every statement, depth first
  const go = s => {
    if (!s) return; fn(s);
    switch (s.k) {
      case 'block': s.body.forEach(go); break;
      case 'if': go(s.a); go(s.b); break;
      case 'for': go(s.init); go(s.body); break;
      case 'while': case 'do': go(s.body); break;
    }
  };
  list.forEach(go);
}
function eachExpr(list, fn) {           // every expression inside these statements
  const ex = e => {
    if (!e) return; fn(e);
    switch (e.k) {
      case 'un': ex(e.a); break;
      case 'bin': case 'logic': ex(e.l); ex(e.r); break;
      case 'cond': ex(e.test); ex(e.a); ex(e.b); break;
      case 'assign': ex(e.target); ex(e.value); break;
      case 'upd': ex(e.target); break;
      case 'call': e.args.forEach(ex); break;
      case 'idx': ex(e.obj); ex(e.i); break;
      case 'len': ex(e.obj); break;
      case 'arr': e.elems.forEach(ex); break;
    }
  };
  eachStmt(list, s => {
    switch (s.k) {
      case 'expr': ex(s.e); break;
      case 'var': s.decls.forEach(d => ex(d.init)); break;
      case 'if': case 'while': case 'do': ex(s.test); break;
      case 'for': ex(s.test); ex(s.update); break;
      case 'return': ex(s.a); break;
    }
  });
}
const builtinName = n => n in NAT || n in ALIAS || n in CONSTS || n === 'array' || n === 'Math';

function analyse(prog) {
  const funcs = new Map();
  prog.funcs.forEach((f, k) => {
    if (funcs.has(f.name)) fail(`function ${f.name} is declared twice`, f.line);
    if (builtinName(f.name)) fail(`"${f.name}" is a built-in name; pick another name for your function`, f.line);
    if (f.params.length > LIM.params) fail(`${f.name} has more than ${LIM.params} parameters`, f.line);
    funcs.set(f.name, { idx: k + 1, node: f, nParams: f.params.length });
  });
  if (funcs.has('render2D') && !funcs.has('render')) { const r = funcs.get('render2D'); funcs.delete('render2D'); r.node.name = 'render'; funcs.set('render', r); }
  if (funcs.size + 1 > LIM.funcs) fail(`too many functions (the limit is ${LIM.funcs - 1})`);

  const globals = new Map(), gconst = new Set();
  const addG = (name, line, isConst) => {
    if (builtinName(name)) fail(`"${name}" is a built-in name; pick another name`, line);
    if (funcs.has(name)) fail(`"${name}" is already the name of a function`, line);
    if (!globals.has(name)) globals.set(name, globals.size);
    if (isConst) gconst.add(name);
  };
  eachStmt(prog.init, s => { if (s.k === 'var') s.decls.forEach(d => addG(d.name, d.line, s.kind === 'const')); });

  const fctx = [{ name: '(top level)', locals: new Map(), lconst: new Set(), node: null, stmts: prog.init, top: true }];
  for (const f of prog.funcs) {
    const locals = new Map(), lconst = new Set();
    f.params.forEach(p => { if (builtinName(p)) fail(`"${p}" is a built-in name; pick another parameter name`, f.line); if (locals.has(p)) fail(`parameter ${p} appears twice`, f.line); locals.set(p, locals.size); });
    eachStmt(f.body.body, s => {
      if (s.k === 'func') fail('functions can only be declared at the top level', s.line);
      if (s.k === 'var') s.decls.forEach(d => {
        if (builtinName(d.name)) fail(`"${d.name}" is a built-in name; pick another name`, d.line);
        if (funcs.has(d.name)) fail(`"${d.name}" is already the name of a function`, d.line);
        if (!locals.has(d.name)) locals.set(d.name, locals.size);
        if (s.kind === 'const') lconst.add(d.name);
      });
    });
    if (locals.size > LIM.locals) fail(`${f.name} uses more than ${LIM.locals} variables`, f.line);
    fctx.push({ name: f.name, locals, lconst, node: f, stmts: f.body.body, top: false });
  }
  // a name that is only ever assigned (never declared) becomes a global, as in Pixelblaze
  for (const c of fctx) eachExpr(c.stmts, e => {
    if ((e.k === 'assign' || e.k === 'upd') && e.target.k === 'id') {
      const n = e.target.name;
      if (!c.locals.has(n) && !globals.has(n)) {
        if (n in CONSTS || n === 'Math') fail(`"${n}" is a built-in constant and can't be changed`, e.line);
        if (funcs.has(n) || n in NAT || n in ALIAS || n === 'array') fail(`"${n}" is a function and can't be changed`, e.line);
        addG(n, e.line, false);
      }
    }
  });
  if (globals.size > LIM.globals) fail(`too many variables at the top level (the limit is ${LIM.globals})`);

  const resolve = (c, name, line) => {
    if (c.locals.has(name)) return { k: 'l', slot: c.locals.get(name), isConst: c.lconst.has(name) };
    if (globals.has(name)) return { k: 'g', slot: globals.get(name), isConst: gconst.has(name) };
    if (name in CONSTS) return { k: 'c', v: CONSTS[name] };
    if (funcs.has(name) || name in NAT || name in ALIAS || name === 'array') fail(`${name} is a function; call it like ${name}(...)`, line);
    fail(`unknown name "${name}"`, line);
  };
  // checks shared by both outputs
  for (const c of fctx) eachExpr(c.stmts, e => {
    if (e.k === 'assign' || e.k === 'upd') {
      if (e.target.k === 'id' && resolve(c, e.target.name, e.line).isConst) fail(`${e.target.name} is a const and can't be changed`, e.line);
    }
    if (e.k === 'id') resolve(c, e.name, e.line);
    if (e.k === 'call') {
      const n = ALIAS[e.name] || e.name;
      if (n === 'array') {
        if (!c.top) fail('array() can only be used at the top level, so the memory is set aside once', e.line);
        if (e.args.length !== 1) fail('array(n) takes one number: how many items', e.line);
      } else if (funcs.has(n)) {
        if (e.args.length > funcs.get(n).nParams) fail(`${n} takes ${funcs.get(n).nParams} values but was given ${e.args.length}`, e.line);
      } else if (NAT[n]) {
        const d = NAT[n];
        if (e.args.length < d.min || e.args.length > d.max) fail(`${n} takes ${d.min === d.max ? d.min : d.min + ' to ' + d.max} values but was given ${e.args.length}`, e.line);
      } else if (c.locals.has(n) || globals.has(n)) fail(`${n} is a variable, not a function`, e.line);
      else fail(`unknown function "${e.name}"`, e.line);
    }
    if (e.k === 'arr' && !c.top) fail('[...] lists can only be made at the top level, so the memory is set aside once', e.line);
  });
  return { funcs, globals, fctx, resolve };
}

// ============================== bytecode ==============================
function fold(e, c, sem) {
  switch (e.k) {
    case 'num': return e.v;
    case 'id': { const r = c.locals.has(e.name) || sem.globals.has(e.name) ? null : (e.name in CONSTS ? CONSTS[e.name] : null); return r === null ? undefined : r; }
    case 'un': { const a = fold(e.a, c, sem); if (a === undefined) return; if (e.op === '-') return -a; if (e.op === '+') return a; return; }
    case 'bin': {
      if (!'+-*/%**'.includes(e.op) || e.op.length > 2) return;
      const a = fold(e.l, c, sem), b = fold(e.r, c, sem); if (a === undefined || b === undefined) return;
      switch (e.op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b; case '**': return Math.pow(a, b); }
    }
  }
}

function genBytecode(prog, sem) {
  const code = [], consts = [], ckeys = new Map();
  const b8 = v => code.push(v & 255), b16 = v => code.push(v & 255, (v >> 8) & 255);
  const label = () => ({ pos: -1, refs: [] });
  const jump = (op, L) => { code.push(op); if (L.pos >= 0) b16(L.pos); else { L.refs.push(code.length); b16(0); } };
  const mark = L => { L.pos = code.length; for (const r of L.refs) { code[r] = L.pos & 255; code[r + 1] = (L.pos >> 8) & 255; } };
  const pushK = v => {
    if (Object.is(v, 0)) return code.push(OP.PUSH0);
    if (v === 1) return code.push(OP.PUSH1);
    const f = Math.fround(v), key = Number.isNaN(f) ? 'NaN' : Object.is(f, -0) ? '-0' : String(f);
    let i = ckeys.get(key);
    if (i === undefined) { i = consts.length; if (i >= LIM.consts) fail(`too many different numbers (the limit is ${LIM.consts})`); consts.push(f); ckeys.set(key, i); }
    code.push(OP.PUSHK); b16(i);
  };
  let c = null, loops = [];
  const load = r => r.k === 'l' ? (code.push(OP.LDL), b8(r.slot)) : r.k === 'g' ? (code.push(OP.LDG), b16(r.slot)) : pushK(r.v);
  const store = r => r.k === 'l' ? (code.push(OP.STL), b8(r.slot)) : (code.push(OP.STG), b16(r.slot));
  const arith = op => { const o = BINOP[op]; if (!o) fail(`operator ${op} isn't supported`); code.push(o); };

  function ex(e, want) {
    const fv = fold(e, c, sem);
    if (fv !== undefined) { if (want) pushK(fv); return; }
    switch (e.k) {
      case 'num': if (want) pushK(e.v); return;
      case 'id': if (want) load(sem.resolve(c, e.name, e.line)); return;
      case 'un':
        ex(e.a, true);
        if (e.op === '-') code.push(OP.NEG); else if (e.op === '!') code.push(OP.NOT); else if (e.op === '~') code.push(OP.BNOT);
        break;
      case 'bin': ex(e.l, true); ex(e.r, true); arith(e.op); break;
      case 'logic': {
        const L = label(); ex(e.l, true); code.push(OP.DUP); jump(e.op === '&&' ? OP.JZ : OP.JNZ, L); code.push(OP.POP); ex(e.r, true); mark(L); break;
      }
      case 'cond': {
        const Le = label(), Lend = label(); ex(e.test, true); jump(OP.JZ, Le); ex(e.a, true); jump(OP.JMP, Lend); mark(Le); ex(e.b, true); mark(Lend); break;
      }
      case 'assign': {
        const op = e.op === '=' ? null : e.op.slice(0, -1);
        if (e.target.k === 'id') {
          const r = sem.resolve(c, e.target.name, e.line);
          if (op) { load(r); ex(e.value, true); arith(op); } else ex(e.value, true);
          if (want) code.push(OP.DUP); store(r); return;
        }
        ex(e.target.obj, true); ex(e.target.i, true);
        if (op) { code.push(OP.DUP2, OP.AGET); ex(e.value, true); arith(op); } else ex(e.value, true);
        code.push(OP.ASET); break;
      }
      case 'upd': {
        const d = e.op === '++' ? OP.ADD : OP.SUB, back = e.op === '++' ? OP.SUB : OP.ADD;
        if (e.target.k === 'id') {
          const r = sem.resolve(c, e.target.name, e.line);
          load(r);
          if (want && !e.pre) { code.push(OP.DUP, OP.PUSH1, d); store(r); return; }
          code.push(OP.PUSH1, d); if (want) code.push(OP.DUP); store(r); return;
        }
        ex(e.target.obj, true); ex(e.target.i, true); code.push(OP.DUP2, OP.AGET, OP.PUSH1, d, OP.ASET);
        if (want && !e.pre) code.push(OP.PUSH1, back);
        break;
      }
      case 'call': {
        const n = ALIAS[e.name] || e.name;
        if (n === 'array') { ex(e.args[0], true); code.push(OP.ANEW); break; }
        if (sem.funcs.has(n)) {
          const f = sem.funcs.get(n);
          e.args.forEach(a => ex(a, true)); for (let k = e.args.length; k < f.nParams; k++) code.push(OP.PUSH0);
          code.push(OP.CALL); b8(f.idx); break;
        }
        const d = NAT[n]; let argc = e.args.length;
        e.args.forEach(a => ex(a, true));
        if (d.def) for (; argc < d.def.length && argc < d.max; argc++) pushK(d.def[argc]);
        code.push(OP.NCALL); b8(d.id); b8(argc); break;
      }
      case 'idx': ex(e.obj, true); ex(e.i, true); code.push(OP.AGET); break;
      case 'len': ex(e.obj, true); code.push(OP.ALEN); break;
      case 'arr': {
        pushK(e.elems.length); code.push(OP.ANEW);
        e.elems.forEach((el, k) => { code.push(OP.DUP); pushK(k); ex(el, true); code.push(OP.ASET, OP.POP); });
        break;
      }
      default: fail('this kind of expression isn\'t supported', e.line);
    }
    if (!want) code.push(OP.POP);
  }
  function st(s) {
    if (!s) return;
    switch (s.k) {
      case 'empty': return;
      case 'expr': ex(s.e, false); return;
      case 'block': s.body.forEach(st); return;
      case 'var': for (const d of s.decls) if (d.init) ex({ k: 'assign', op: '=', target: { k: 'id', name: d.name, line: d.line }, value: d.init, line: d.line }, false); return;
      case 'if': {
        const Le = label(), Lend = label(); ex(s.test, true); jump(OP.JZ, Le); st(s.a);
        if (s.b) { jump(OP.JMP, Lend); mark(Le); st(s.b); mark(Lend); } else mark(Le);
        return;
      }
      case 'while': {
        const Lt = label(), Le = label(); mark(Lt); ex(s.test, true); jump(OP.JZ, Le);
        loops.push({ brk: Le, cont: Lt }); st(s.body); loops.pop(); jump(OP.JMP, Lt); mark(Le); return;
      }
      case 'do': {
        const Lt = label(), Lc = label(), Le = label(); mark(Lt);
        loops.push({ brk: Le, cont: Lc }); st(s.body); loops.pop(); mark(Lc); ex(s.test, true); jump(OP.JNZ, Lt); mark(Le); return;
      }
      case 'for': {
        const Lt = label(), Lc = label(), Le = label();
        st(s.init); mark(Lt); if (s.test) { ex(s.test, true); jump(OP.JZ, Le); }
        loops.push({ brk: Le, cont: Lc }); st(s.body); loops.pop();
        mark(Lc); if (s.update) ex(s.update, false); jump(OP.JMP, Lt); mark(Le); return;
      }
      case 'break': case 'continue': {
        const L = loops[loops.length - 1]; if (!L) fail(`${s.k} outside a loop`, s.line);
        jump(OP.JMP, s.k === 'break' ? L.brk : L.cont); return;
      }
      case 'return':
        if (c.top) fail('return can only be used inside a function', s.line);
        if (s.a) { ex(s.a, true); code.push(OP.RET); } else code.push(OP.RET0);
        return;
    }
    fail('this kind of statement isn\'t supported', s.line);
  }
  const fns = [];
  for (const fc of sem.fctx) {
    c = fc; loops = [];
    const entry = code.length;
    fc.stmts.forEach(st); code.push(OP.RET0);
    fns.push({ entry, nParams: fc.node ? fc.node.params.length : 0, nLocals: fc.locals.size, name: fc.name });
  }
  return { code, consts, fns };
}

// Checks the bytecode the same way the ESP32 does before running it; returns the stack each function needs
const OPLEN = {}; [[OP.PUSHK, 2], [OP.LDG, 2], [OP.STG, 2], [OP.LDL, 1], [OP.STL, 1], [OP.JMP, 2], [OP.JZ, 2], [OP.JNZ, 2], [OP.CALL, 1], [OP.NCALL, 2]].forEach(([o, n]) => { OPLEN[o] = n; });
function verify(code, fns, nGlobals, nConsts) {
  const isStart = new Uint8Array(code.length), maxs = [];
  for (let f = 0; f < fns.length; f++) {
    const a = fns[f].entry, b = f + 1 < fns.length ? fns[f + 1].entry : code.length;
    for (let pc = a; pc < b;) {
      const op = code[pc];
      if (!(op >= 1 && op <= OP.ALEN)) throw new Error(`bad opcode ${op} at ${pc}`);
      isStart[pc] = 1; pc += 1 + (OPLEN[op] || 0);
      if (pc > b) throw new Error(`instruction runs past the end of function ${f}`);
    }
    const depth = new Int16Array(b - a).fill(-1), work = [[a, 0]]; let max = 0;
    const u16 = p => code[p] | (code[p + 1] << 8);
    while (work.length) {
      let [pc, d] = work.pop();
      for (;;) {
        if (pc < a || pc >= b || !isStart[pc]) throw new Error(`jump to a bad place in function ${f}`);
        if (depth[pc - a] >= 0) { if (depth[pc - a] !== d) throw new Error(`stack mismatch at ${pc}`); break; }
        depth[pc - a] = d;
        const op = code[pc]; let need = 0, delta = 0, end = false, to = -1, cond = false;
        switch (op) {
          case OP.PUSHK: if (u16(pc + 1) >= nConsts) throw new Error('bad constant'); delta = 1; break;
          case OP.PUSH0: case OP.PUSH1: delta = 1; break;
          case OP.LDG: if (u16(pc + 1) >= nGlobals) throw new Error('bad global'); delta = 1; break;
          case OP.STG: if (u16(pc + 1) >= nGlobals) throw new Error('bad global'); need = 1; delta = -1; break;
          case OP.LDL: if (code[pc + 1] >= fns[f].nLocals) throw new Error('bad local'); delta = 1; break;
          case OP.STL: if (code[pc + 1] >= fns[f].nLocals) throw new Error('bad local'); need = 1; delta = -1; break;
          case OP.POP: need = 1; delta = -1; break;
          case OP.DUP: need = 1; delta = 1; break;
          case OP.DUP2: need = 2; delta = 2; break;
          case OP.NEG: case OP.NOT: case OP.BNOT: case OP.ANEW: case OP.ALEN: need = 1; break;
          case OP.JMP: to = u16(pc + 1); end = true; break;
          case OP.JZ: case OP.JNZ: need = 1; delta = -1; to = u16(pc + 1); cond = true; break;
          case OP.CALL: { const g = code[pc + 1]; if (g < 1 || g >= fns.length) throw new Error('bad call'); need = fns[g].nParams; delta = 1 - need; break; }
          case OP.NCALL: { const id = code[pc + 1], n = code[pc + 2]; if (id >= NATIVES.length || n < NATIVES[id][1] || n > NATIVES[id][2]) throw new Error('bad built-in call'); need = n; delta = 1 - n; break; }
          case OP.RET: need = 1; end = true; break;
          case OP.RET0: end = true; break;
          case OP.AGET: need = 2; delta = -1; break;
          case OP.ASET: need = 3; delta = -2; break;
          default: need = 2; delta = -1;    // two-number operators
        }
        if (d < need) throw new Error(`stack underflow at ${pc}`);
        d += delta; if (d > max) max = d;
        if (to >= 0 && cond) work.push([to, d]);
        if (to >= 0 && !cond) { pc = to; continue; }
        if (end) break;
        pc += 1 + (OPLEN[op] || 0);
      }
    }
    maxs.push(max);
  }
  return maxs;
}

// ============================== JavaScript (page preview) ==============================
function genJS(prog, sem) {
  let c = null;
  const num = v => Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Infinity' : v === -Infinity ? '(-Infinity)' : (v < 0 || Object.is(v, -0)) ? `(${v === 0 ? '-0' : String(v)})` : String(v);
  const nm = r => r.k === 'l' ? `l_${c.slotName[r.slot]}` : `g_${sem.gname[r.slot]}`;
  const AOP = { '+': 0, '-': 1, '*': 2, '/': 3, '%': 4, '**': 5, '&': 6, '|': 7, '^': 8, '<<': 9, '>>': 10, '>>>': 11 };
  function ex(e) {
    switch (e.k) {
      case 'num': return num(e.v);
      case 'id': { const r = sem.resolve(c, e.name, e.line); return r.k === 'c' ? num(r.v) : nm(r); }
      case 'un': { const a = ex(e.a); return e.op === '!' ? `(+!${a})` : e.op === '-' ? `(-${a})` : e.op === '+' ? `(+${a})` : `(~${a})`; }
      case 'bin': {
        const l = ex(e.l), r = ex(e.r);
        const cmp = { '<': '<', '<=': '<=', '>': '>', '>=': '>=', '==': '===', '!=': '!==', '===': '===', '!==': '!==' }[e.op];
        if (cmp) return `(+(${l}${cmp}${r}))`;
        if (e.op === '**') return `Math.pow(${l},${r})`;
        return `(${l}${e.op}${r})`;
      }
      case 'logic': return `(${ex(e.l)}${e.op}${ex(e.r)})`;
      case 'cond': return `(${ex(e.test)}?${ex(e.a)}:${ex(e.b)})`;
      case 'assign': {
        const op = e.op === '=' ? null : e.op.slice(0, -1);
        if (e.target.k === 'id') {
          const n = nm(sem.resolve(c, e.target.name, e.line));
          if (op === '**') return `(${n}=Math.pow(${n},${ex(e.value)}))`;
          return `(${n}${e.op}${ex(e.value)})`;
        }
        if (!op) return `as(${ex(e.target.obj)},${ex(e.target.i)},${ex(e.value)})`;
        return `aop(${ex(e.target.obj)},${ex(e.target.i)},${ex(e.value)},${AOP[op]})`;
      }
      case 'upd':
        if (e.target.k === 'id') { const n = nm(sem.resolve(c, e.target.name, e.line)); return e.pre ? `(${e.op}${n})` : `(${n}${e.op})`; }
        return `aupd(${ex(e.target.obj)},${ex(e.target.i)},${e.op === '++' ? 1 : -1},${e.pre ? 0 : 1})`;
      case 'call': {
        const n = ALIAS[e.name] || e.name, args = e.args.map(ex);
        if (n === 'array') return `anew(${args[0]})`;
        if (sem.funcs.has(n)) { const f = sem.funcs.get(n); while (args.length < f.nParams) args.push('0'); return `f_${n}(${args.join(',')})`; }
        const d = NAT[n]; if (d.def) while (args.length < d.def.length && args.length < d.max) args.push(num(d.def[args.length]));
        return `N.${n}(${args.join(',')})`;
      }
      case 'idx': return `ag(${ex(e.obj)},${ex(e.i)})`;
      case 'len': return `alen(${ex(e.obj)})`;
      case 'arr': return `alit([${e.elems.map(ex).join(',')}])`;
    }
    fail('this kind of expression isn\'t supported', e.line);
  }
  const tick = `if(++R.ops>${STEPS})R.over();`;
  function st(s, ind) {
    if (!s) return '';
    switch (s.k) {
      case 'empty': return '';
      case 'expr': return `${ind}${ex(s.e)};\n`;
      case 'block': return `${ind}{\n${s.body.map(x => st(x, ind + ' ')).join('')}${ind}}\n`;
      case 'var': return s.decls.filter(d => d.init).map(d => `${ind}${nm(sem.resolve(c, d.name, d.line))}=${ex(d.init)};\n`).join('');
      case 'if': return `${ind}if(${ex(s.test)})\n${st(s.a, ind + ' ') || ind + ' ;\n'}${s.b ? `${ind}else\n${st(s.b, ind + ' ') || ind + ' ;\n'}` : ''}`;
      case 'while': return `${ind}while(${ex(s.test)}){${tick}\n${st(s.body, ind + ' ')}${ind}}\n`;
      case 'do': return `${ind}do{${tick}\n${st(s.body, ind + ' ')}${ind}}while(${ex(s.test)});\n`;
      case 'for': {
        const init = s.init ? (s.init.k === 'var' ? s.init.decls.filter(d => d.init).map(d => `${nm(sem.resolve(c, d.name, d.line))}=${ex(d.init)}`).join(',') : ex(s.init.e)) : '';
        return `${ind}for(${init};${s.test ? ex(s.test) : ''};${s.update ? ex(s.update) : ''}){${tick}\n${st(s.body, ind + ' ')}${ind}}\n`;
      }
      case 'break': case 'continue': return `${ind}${s.k};\n`;
      case 'return': return `${ind}return ${s.a ? ex(s.a) : '0'};\n`;
    }
    return '';
  }
  let out = '"use strict";\nconst N=R.n,ag=R.ag,as=R.as,aop=R.aop,aupd=R.aupd,anew=R.anew,alit=R.alit,alen=R.alen;\n';
  if (sem.gname.length) out += `let ${sem.gname.map(g => `g_${g}=0`).join(',')};\n`;
  for (const fc of sem.fctx) {
    c = fc;
    c.slotName = []; fc.locals.forEach((slot, n) => { c.slotName[slot] = n; });
    const body = fc.stmts.map(s => st(s, ' ')).join('');
    if (fc.top) { out += `function $init(){\n${body}}\n`; continue; }
    const params = fc.node.params.map(p => `l_${p}`), rest = [...fc.locals.keys()].slice(params.length).map(n => `l_${n}=0`);
    out += `function F_${fc.name}(${params.join(',')}){\n${rest.length ? ` let ${rest.join(',')};\n` : ''}${body} return 0;\n}\n`;
    const a = params.map((_, k) => 'a' + k).join(',');
    out += `function f_${fc.name}(${a}){if(++R.dep>${LIM.frames - 1})R.deep();const r=F_${fc.name}(${a});R.dep--;return r;}\n`;
  }
  out += `return {init:$init,before:${sem.funcs.has('beforeRender') ? 'f_beforeRender' : 'null'},render:${sem.funcs.has('render') ? 'f_render' : 'null'}};\n`;
  return out;
}

// ============================== the whole compile ==============================
function meta(src) {
  const m = {};
  for (const line of src.split('\n').slice(0, 40)) {
    const r = /^\s*\/\/\s*(name|gas|about)\s*:\s*(.*?)\s*$/i.exec(line);
    if (r) m[r[1].toLowerCase()] = r[2];
  }
  return m;
}
const fnv = bytes => { let h = 0x811c9dc5; for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
const hex8 = h => ('00000000' + h.toString(16)).slice(-8);

function compile(src, opts = {}) {
  const md = meta(src);
  const id = String(opts.id || 'script').toLowerCase().replace(/\.js$/, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, LIM.id) || 'script';
  let name = (md.name || opts.name || id).replace(/["\\\u0000-\u001f\u007f-\uffff]/g, '').trim().slice(0, LIM.name) || id;
  const gas = /^(yes|true|1|on)$/i.test(md.gas || '');
  const prog = parse(src), sem = analyse(prog);
  sem.gname = []; sem.globals.forEach((slot, n) => { sem.gname[slot] = n; });
  if (!sem.funcs.has('render')) fail('the script needs a render(index, x, y) function that sets each light\'s colour');
  const bc = genBytecode(prog, sem);
  let maxs;
  try { maxs = verify(bc.code, bc.fns, sem.globals.size, bc.consts.length); } catch (e) { fail('internal check failed: ' + e.message); }
  maxs.forEach((m, k) => { if (m + bc.fns[k].nLocals > 200) fail(`${bc.fns[k].name} is too deeply nested to run on the lights`); });
  // file: see script_vm.h for the same layout
  const nb = [...Buffer_from(name)];
  const head = [0x4C, 0x53, 0x56, 0x31, FORMAT, gas ? 1 : 0, nb.length, ...nb];
  const out = head.slice();
  const u16 = v => out.push(v & 255, (v >> 8) & 255);
  u16(sem.globals.size); u16(bc.consts.length);
  const f32 = new DataView(new ArrayBuffer(4));
  for (const k of bc.consts) { f32.setFloat32(0, k, true); out.push(f32.getUint8(0), f32.getUint8(1), f32.getUint8(2), f32.getUint8(3)); }
  out.push(bc.fns.length);
  for (const f of bc.fns) { u16(f.entry); out.push(f.nParams, f.nLocals); }
  const fidx = n => sem.funcs.has(n) ? sem.funcs.get(n).idx : 255;
  out.push(0, fidx('beforeRender'), fidx('render'));
  u16(bc.code.length); out.push(...bc.code);
  if (out.length > LIM.file) fail(`the script is too big for the lights (${out.length} bytes, the limit is ${LIM.file})`);
  const bytes = Uint8Array.from(out);
  const rp = sem.funcs.get('render').nParams;
  return { id, name, gas, bytes, hash: hex8(fnv(bytes)), js: genJS(prog, sem), size: bytes.length, renderParams: rp,
           globals: sem.globals.size, consts: bc.consts.length, code: bc.code.length, about: md.about || '' };
}
function Buffer_from(s) { const a = []; for (const ch of s) { const c = ch.charCodeAt(0); a.push(c < 128 ? c : 63); } return a; }

// ============================== running a script in JavaScript ==============================
// env: { N, geo: {panel,row,col,pcol,pcols,band,side,outward,ring,px,py,mapx} (arrays by data index),
//        map: 0|1|2, S: live sensor object {rpm,thr,brake,left,right,hazard,lights,rev,blink,pop},
//        out: Int32Array data index -> where it goes in the frame buffer, X/Y: render x and y }
let PERM = null;
function perm() {
  if (PERM) return PERM;
  const p = new Uint8Array(512); for (let i = 0; i < 256; i++) p[i] = i;
  let s = 0x2545F491;
  for (let i = 255; i > 0; i--) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; const j = s % (i + 1); const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 256; i++) p[256 + i] = p[i];
  return (PERM = p);
}
function noise3(x, y, z) {
  if (!(Math.abs(x) < 1e6 && Math.abs(y) < 1e6 && Math.abs(z) < 1e6)) return 0;
  const p = perm();
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
  const X = fx & 255, Y = fy & 255, Z = fz & 255;
  x -= fx; y -= fy; z -= fz;
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10), lerp = (t, a, b) => a + t * (b - a);
  const grad = (h, x, y, z) => { h &= 15; const u = h < 8 ? x : y, v = h < 4 ? y : (h === 12 || h === 14 ? x : z); return ((h & 1) ? -u : u) + ((h & 2) ? -v : v); };
  const u = fade(x), v = fade(y), w = fade(z);
  const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z, B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
  return lerp(w, lerp(v, lerp(u, grad(p[AA], x, y, z), grad(p[BA], x - 1, y, z)), lerp(u, grad(p[AB], x, y - 1, z), grad(p[BB], x - 1, y - 1, z))),
                 lerp(v, lerp(u, grad(p[AA + 1], x, y, z - 1), grad(p[BA + 1], x - 1, y, z - 1)), lerp(u, grad(p[AB + 1], x, y - 1, z - 1), grad(p[BB + 1], x - 1, y - 1, z - 1))));
}
const c01 = v => v > 0 ? (v < 1 ? v : 1) : 0;
const fract = v => v - Math.floor(v);

function instantiate(compiled, env, opts = {}) {
  const make = compiled._make || (compiled._make = new Function('R', compiled.js));
  const N = env.N, G = env.geo, S = env.S;
  const R = { ops: 0, dep: 0, used: 0, pool: new Float32Array(LIM.pool), buf: null, o: -3, now: 0,
              rng: (opts.seed >>> 0) || ((Math.random() * 4294967295) >>> 0) || 1 };
  const pool = R.pool;
  const halt = msg => { const e = new ScriptError(msg); e.runtime = true; throw e; };
  R.over = () => halt('a loop ran too long (more than a million steps in one frame)');
  R.deep = () => halt(`functions call each other more than ${LIM.frames - 1} deep`);
  const ok = h => h >= 1 && h <= R.used;
  R.anew = n => {
    if (!(n >= 0)) n = 0; n = Math.trunc(n);
    if (n > LIM.pool || R.used + 1 + n > LIM.pool) halt(`arrays need more than ${LIM.pool} numbers in total`);
    pool[R.used] = n; const h = R.used + 1; R.used += 1 + n; return h;
  };
  R.alit = list => { const h = R.anew(list.length); for (let k = 0; k < list.length; k++) pool[h + k] = list[k]; return h; };
  R.alen = h => ok(h) ? pool[Math.trunc(h) - 1] : 0;
  R.ag = (h, i) => { if (!ok(h)) return 0; h = Math.trunc(h); if (!(i >= 0 && i < pool[h - 1])) return 0; const k = h + Math.trunc(i); return k < R.used ? pool[k] : 0; };
  R.as = (h, i, v) => { if (ok(h)) { h = Math.trunc(h); if (i >= 0 && i < pool[h - 1]) { const k = h + Math.trunc(i); if (k < R.used) pool[k] = v; } } return v; };
  const ARITH = [(a, b) => a + b, (a, b) => a - b, (a, b) => a * b, (a, b) => a / b, (a, b) => a % b, (a, b) => Math.pow(a, b),
    (a, b) => a & b, (a, b) => a | b, (a, b) => a ^ b, (a, b) => a << b, (a, b) => a >> b, (a, b) => a >>> b];
  R.aop = (h, i, v, k) => R.as(h, i, ARITH[k](R.ag(h, i), v));
  R.aupd = (h, i, d, post) => { const o = R.ag(h, i); R.as(h, i, o + d); return post ? o : o + d; };
  const rnd = () => { let s = R.rng; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; R.rng = s >>> 0; return (R.rng >>> 8) / 16777216; };
  const put = (r, g, b) => { const o = R.o; if (o >= 0) { R.buf[o] = r; R.buf[o + 1] = g; R.buf[o + 2] = b; } return 0; };
  const gi = (arr, i) => (i >= 0 && i < N) ? arr[Math.trunc(i)] : 0;
  const mm = (pick) => function () { let r = arguments[0]; for (let k = 1; k < arguments.length; k++) if (pick(arguments[k], r)) r = arguments[k]; return r; };
  R.n = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
    sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: x => Math.floor(x + 0.5), trunc: Math.trunc,
    fract, sign: x => x > 0 ? 1 : x < 0 ? -1 : 0, min: mm((a, r) => a < r), max: mm((a, r) => a > r), pow: Math.pow,
    exp: Math.exp, log: Math.log, log2: Math.log2, hypot: (a, b, c = 0) => Math.sqrt(a * a + b * b + c * c),
    clamp: (x, lo, hi) => x < lo ? lo : x > hi ? hi : x, mix: (a, b, t) => a + (b - a) * t,
    smoothstep: (e0, e1, x) => { let t = (x - e0) / (e1 - e0); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); },
    mod: (a, b) => a - b * Math.floor(a / b), wave: x => (1 + Math.sin(x * 2 * Math.PI)) / 2,
    triangle: x => 1 - Math.abs(2 * fract(x) - 1), square: (x, d) => fract(x) < d ? 1 : 0,
    time: iv => fract(R.now / (65.536 * iv)), random: n => rnd() * n, noise: noise3,
    hsv: (h, s, v) => {
      if (!(Math.abs(h) < 1e6)) h = 0; s = c01(s); v = c01(v);
      h = (h - Math.floor(h)) * 6; const i = h | 0, f = h - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
      switch (i % 6) { case 0: return put(v, t, p); case 1: return put(q, v, p); case 2: return put(p, v, t); case 3: return put(p, q, v); case 4: return put(t, p, v); default: return put(v, p, q); }
    },
    rgb: (r, g, b) => put(c01(r), c01(g), c01(b)), now: () => R.now,
    panel: i => gi(G.panel, i), row: i => gi(G.row, i), col: i => gi(G.col, i), pcol: i => gi(G.pcol, i),
    pcols: i => gi(G.pcols, i), band: i => gi(G.band, i), side: i => gi(G.side, i), outward: i => gi(G.outward, i),
    ring: i => gi(G.ring, i), px: i => gi(G.px, i), py: i => gi(G.py, i), mapx: i => gi(G.mapx, i), mapping: () => env.map,
    rpm: () => S.rpm, throttle: () => S.thr, brake: () => S.brake, left: () => S.left, right: () => S.right,
    hazard: () => S.hazard, lights: () => S.lights, reverse: () => S.rev, blink: () => S.blink, pop: () => S.pop,
  };
  const P = make(R);
  let failed = null;
  const guard = fn => { try { fn(); } catch (e) { failed = e instanceof ScriptError ? e : new ScriptError(e instanceof RangeError ? 'functions call each other too deeply' : String(e.message || e)); if (opts.onError) opts.onError(failed); } };
  guard(() => { R.ops = 0; R.o = -3; P.init(); });
  return {
    get failed() { return failed; },
    get used() { return R.used; },
    get pool() { return pool; },
    frame(b, t, dt) {
      if (failed) { b.fill(0); return false; }
      R.now = t; R.ops = 0; R.dep = 0; R.buf = b; R.o = -3;
      guard(() => {
        if (P.before) P.before(dt);
        const out = env.out, X = env.X, Y = env.Y;
        for (let i = 0; i < N; i++) { const o = out[i] * 3; R.o = o; b[o] = 0; b[o + 1] = 0; b[o + 2] = 0; P.render(i, X[i], Y[i]); }
      });
      R.o = -3;
      if (failed) { b.fill(0); return false; }
      return true;
    },
  };
}

function toBase64(bytes) {
  if (typeof btoa === 'function') { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
  return Buffer.from(bytes).toString('base64');
}

// ============================== keeping the ESP32 in step ==============================
// list: compiled scripts in the order they should appear. io.send(line) writes one Bluetooth packet
// (with response); io.ask(line, match, ms) writes one and waits for a JSON reply that match() accepts.
// Sends only scripts the ESP32 doesn't have (or has an older version of), then the order.
const PIECE = 90;                        // bytes per #d line: 120 base64 characters, one packet
async function sendScript(s, io) {
  await io.ask(`#p ${s.id} ${s.bytes.length} ${s.hash}`, m => m.sp === s.id ? m : null, 6000);
  let n = 0;
  for (let off = 0; off < s.bytes.length; off += PIECE) {
    await io.send(`#d ${off} ${toBase64(s.bytes.subarray(off, off + PIECE))}`);
    if (++n % 10 === 0 && off + PIECE < s.bytes.length) {           // let the ESP32 catch up every 900 bytes
      const r = await io.ask('#k', m => (m.sk !== undefined || m.sp === s.id) ? m : null, 6000);
      if (r.sk !== off + PIECE) throw new Error(`the lights got ${r.sk} of ${off + PIECE} bytes`);
    }
  }
  await io.ask('#e', m => m.se === s.id ? m : null, 10000);
}
async function syncScripts(list, io, status = () => {}) {
  const dev = await io.ask('#l', m => Array.isArray(m.scripts) ? m : null, 6000);
  if (!dev.fs) throw new Error('the lights have no file space for scripts; flash them with a partition scheme that has SPIFFS');
  const have = new Map(dev.scripts.map(s => [s.id, s.h]));
  const todo = list.filter(s => have.get(s.id) !== s.hash);
  let k = 0;
  for (const s of todo) {
    status(`Sending ${s.name} to the lights (${++k} of ${todo.length})`, k - 1, todo.length);
    try { await sendScript(s, io); }
    catch (e) { if (e.fromLights === false || /timed out/.test(e.message)) throw e; await sendScript(s, io); }   // one retry
  }
  const want = list.map(s => s.id).join(' '), now = dev.scripts.map(s => s.id).join(' ');
  if (todo.length || want !== now) {
    let line = '#o';
    for (const s of list) { if ((line + ' ' + s.id).length > 170) { await io.send(line); line = '#o+'; } line += ' ' + s.id; }
    await io.send(line);
    await io.ask('#c', m => m.sc !== undefined ? m : null, 15000);
  }
  return { sent: todo.length, total: list.length, changed: !!(todo.length || want !== now), mem: dev.mem };
}

return { compile, instantiate, verify, toBase64, parse, syncScripts, NATIVES, OP, LIM, FORMAT, ScriptError, fnv };
});
