export interface RlsAuthContext {
  userId: string;
  role: string;
  orgIds: string[];
  tenantId: string;
  branch: string;
  claims?: Record<string, unknown>;
}

export interface RlsContext {
  auth?: RlsAuthContext;
  row?: Record<string, unknown>;
  input?: Record<string, unknown>;
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_ROOTS = new Set(["auth", "row", "input"]);

type TokenType =
  | "string"
  | "number"
  | "boolean"
  | "null"
  | "ident"
  | "dot"
  | "lparen"
  | "rparen"
  | "comma"
  | "op"
  | "eof";

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i]!;

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // String literals
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i++;
      let str = "";
      let closed = false;
      while (i < len) {
        const c = expr[i]!;
        if (c === "\\") {
          if (i + 1 >= len) {
            throw new Error(`Unterminated escape sequence at position ${i}`);
          }
          const next = expr[i + 1]!;
          if (next === "n") str += "\n";
          else if (next === "t") str += "\t";
          else if (next === "r") str += "\r";
          else str += next;
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i++;
          break;
        }
        str += c;
        i++;
      }
      if (!closed) {
        throw new Error(`Unterminated string literal at position ${start}`);
      }
      tokens.push({ type: "string", value: str, pos: start });
      continue;
    }

    // Two-char operators
    const two = expr.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === "<=" || two === ">=" || two === "&&" || two === "||") {
      tokens.push({ type: "op", value: two, pos: i });
      i += 2;
      continue;
    }

    // Single-char operators & punctuation
    if (ch === "<" || ch === ">" || ch === "!") {
      tokens.push({ type: "op", value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === ".") {
      tokens.push({ type: "dot", value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "comma", value: ch, pos: i });
      i++;
      continue;
    }

    // Numbers (including negative numbers)
    if (
      /[0-9]/.test(ch) ||
      (ch === "-" && i + 1 < len && /[0-9]/.test(expr[i + 1]!))
    ) {
      const start = i;
      if (ch === "-") i++;
      while (i < len && /[0-9]/.test(expr[i]!)) i++;
      if (i < len && expr[i] === ".") {
        i++;
        if (i >= len || !/[0-9]/.test(expr[i]!)) {
          throw new Error(`Invalid number literal at position ${start}`);
        }
        while (i < len && /[0-9]/.test(expr[i]!)) i++;
      }
      tokens.push({ type: "number", value: expr.slice(start, i), pos: start });
      continue;
    }

    // Identifiers and keywords
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < len && /[a-zA-Z0-9_]/.test(expr[i]!)) i++;
      const word = expr.slice(start, i);
      if (word === "true" || word === "false") {
        tokens.push({ type: "boolean", value: word, pos: start });
      } else if (word === "null") {
        tokens.push({ type: "null", value: word, pos: start });
      } else if (word === "in") {
        tokens.push({ type: "op", value: "in", pos: start });
      } else {
        tokens.push({ type: "ident", value: word, pos: start });
      }
      continue;
    }

    throw new Error(`Unexpected character "${ch}" at position ${i} in RLS expression`);
  }

  tokens.push({ type: "eof", value: "", pos: len });
  return tokens;
}

type AstNode =
  | { kind: "literal"; value: string | number | boolean | null }
  | { kind: "path"; segments: string[] }
  | { kind: "unary"; op: "!"; operand: AstNode }
  | { kind: "binary"; op: string; left: AstNode; right: AstNode }
  | { kind: "call"; name: string; args: AstNode[] };

const ALLOWED_FUNCTIONS = new Set(["hasRole", "contains"]);

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos]!;
  }

  private consume(): Token {
    return this.tokens[this.pos++]!;
  }

  private expect(type: TokenType, value?: string): Token {
    const tok = this.peek();
    if (tok.type !== type || (value !== undefined && tok.value !== value)) {
      throw new Error(
        `Expected ${value ?? type} but got "${tok.value || tok.type}" at position ${tok.pos}`,
      );
    }
    return this.consume();
  }

  parse(): AstNode {
    const node = this.parseOr();
    if (this.peek().type !== "eof") {
      const tok = this.peek();
      throw new Error(`Unexpected token "${tok.value}" at position ${tok.pos}`);
    }
    return node;
  }

  private parseOr(): AstNode {
    let left = this.parseAnd();
    while (this.peek().type === "op" && this.peek().value === "||") {
      this.consume();
      const right = this.parseAnd();
      left = { kind: "binary", op: "||", left, right };
    }
    return left;
  }

  private parseAnd(): AstNode {
    let left = this.parseEquality();
    while (this.peek().type === "op" && this.peek().value === "&&") {
      this.consume();
      const right = this.parseEquality();
      left = { kind: "binary", op: "&&", left, right };
    }
    return left;
  }

  private parseEquality(): AstNode {
    let left = this.parseRelational();
    while (
      this.peek().type === "op" &&
      (this.peek().value === "==" || this.peek().value === "!=")
    ) {
      const op = this.consume().value;
      const right = this.parseRelational();
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  private parseRelational(): AstNode {
    let left = this.parseUnary();
    while (
      this.peek().type === "op" &&
      (this.peek().value === "<" ||
        this.peek().value === "<=" ||
        this.peek().value === ">" ||
        this.peek().value === ">=" ||
        this.peek().value === "in")
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  private parseUnary(): AstNode {
    if (this.peek().type === "op" && this.peek().value === "!") {
      this.consume();
      return { kind: "unary", op: "!", operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): AstNode {
    const tok = this.peek();

    if (tok.type === "string") {
      this.consume();
      return { kind: "literal", value: tok.value };
    }
    if (tok.type === "number") {
      this.consume();
      return { kind: "literal", value: Number(tok.value) };
    }
    if (tok.type === "boolean") {
      this.consume();
      return { kind: "literal", value: tok.value === "true" };
    }
    if (tok.type === "null") {
      this.consume();
      return { kind: "literal", value: null };
    }
    if (tok.type === "lparen") {
      this.consume();
      const expr = this.parseOr();
      this.expect("rparen");
      return expr;
    }
    if (tok.type === "ident") {
      const name = this.consume().value;
      if (FORBIDDEN_KEYS.has(name)) {
        throw new Error(`Forbidden identifier "${name}" in RLS expression`);
      }

      // Function call
      if (this.peek().type === "lparen") {
        if (!ALLOWED_FUNCTIONS.has(name)) {
          throw new Error(`Disallowed function "${name}" in RLS expression`);
        }
        this.consume(); // '('
        const args: AstNode[] = [];
        if (this.peek().type !== "rparen") {
          args.push(this.parseOr());
          while (this.peek().type === "comma") {
            this.consume();
            args.push(this.parseOr());
          }
        }
        this.expect("rparen");
        return { kind: "call", name, args };
      }

      // Dotted path
      const segments: string[] = [name];
      if (!ALLOWED_ROOTS.has(name)) {
        throw new Error(
          `Disallowed identifier root "${name}" in RLS expression (allowed: auth, row, input)`,
        );
      }
      while (this.peek().type === "dot") {
        this.consume();
        const nextTok = this.expect("ident");
        if (FORBIDDEN_KEYS.has(nextTok.value)) {
          throw new Error(`Forbidden property access "${nextTok.value}" in RLS expression`);
        }
        segments.push(nextTok.value);
      }
      return { kind: "path", segments };
    }

    throw new Error(`Unexpected token "${tok.value || tok.type}" at position ${tok.pos}`);
  }
}

function resolvePath(segments: string[], ctx: RlsContext): unknown {
  const rootName = segments[0];
  if (!rootName || !ALLOWED_ROOTS.has(rootName)) {
    return undefined;
  }

  let current: unknown;
  if (rootName === "auth") current = ctx.auth;
  else if (rootName === "row") current = ctx.row;
  else if (rootName === "input") current = ctx.input;

  for (let i = 1; i < segments.length; i++) {
    const key = segments[i]!;
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Forbidden property access "${key}" in RLS expression`);
    }
    if (current === null || typeof current !== "object" || Array.isArray(current)) {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, key)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }

  return current;
}

function evalNode(node: AstNode, ctx: RlsContext): unknown {
  switch (node.kind) {
    case "literal":
      return node.value;

    case "path":
      return resolvePath(node.segments, ctx);

    case "unary":
      return !evalNode(node.operand, ctx);

    case "binary": {
      if (node.op === "&&") {
        return Boolean(evalNode(node.left, ctx)) && Boolean(evalNode(node.right, ctx));
      }
      if (node.op === "||") {
        return Boolean(evalNode(node.left, ctx)) || Boolean(evalNode(node.right, ctx));
      }

      const left = evalNode(node.left, ctx);
      const right = evalNode(node.right, ctx);

      switch (node.op) {
        case "==":
          return left === right;
        case "!=":
          return left !== right;
        case "<":
          return (left as number | string) < (right as number | string);
        case "<=":
          return (left as number | string) <= (right as number | string);
        case ">":
          return (left as number | string) > (right as number | string);
        case ">=":
          return (left as number | string) >= (right as number | string);
        case "in":
          if (Array.isArray(right)) {
            return right.includes(left);
          }
          if (typeof right === "string" && typeof left === "string") {
            return right.includes(left);
          }
          return false;
        default:
          throw new Error(`Unknown binary operator "${node.op}"`);
      }
    }

    case "call": {
      if (node.name === "hasRole") {
        if (node.args.length !== 1) {
          throw new Error("hasRole() expects exactly 1 argument");
        }
        const role = evalNode(node.args[0]!, ctx);
        return typeof role === "string" && ctx.auth?.role === role;
      }
      if (node.name === "contains") {
        if (node.args.length !== 2) {
          throw new Error("contains() expects exactly 2 arguments");
        }
        const container = evalNode(node.args[0]!, ctx);
        const item = evalNode(node.args[1]!, ctx);
        if (Array.isArray(container)) {
          return container.includes(item);
        }
        if (typeof container === "string" && typeof item === "string") {
          return container.includes(item);
        }
        return false;
      }
      throw new Error(`Disallowed function "${node.name}"`);
    }
  }
}

export type CompiledRlsExpression = (ctx: RlsContext) => boolean;

export function compileRlsExpression(expr: string): CompiledRlsExpression {
  const trimmed = expr.trim();
  if (!trimmed) {
    throw new Error("RLS expression must not be empty");
  }
  const tokens = tokenize(trimmed);
  const ast = new Parser(tokens).parse();
  return (ctx: RlsContext): boolean => Boolean(evalNode(ast, ctx));
}

export function evaluateRls(expression: string, ctx: RlsContext): boolean {
  return compileRlsExpression(expression)(ctx);
}
