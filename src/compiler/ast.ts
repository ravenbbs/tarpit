export type Ty = 'int' | 'float' | 'bool' | '[int]' | '[float]' | 'void';

interface Span { from: number; to: number; line: number }

export type Expr = Span & { ty?: Ty } & (
  | { k: 'num'; value: number; isFloat: boolean }
  | { k: 'bool'; value: boolean }
  | { k: 'str'; value: string }
  | { k: 'name'; name: string; sym?: Sym }
  | { k: 'un'; op: '-' | '!'; e: Expr }
  | { k: 'bin'; op: string; l: Expr; r: Expr }
  | { k: 'call'; name: string; args: Expr[]; nameTo: number }
  | { k: 'index'; arr: Expr; idx: Expr }
  | { k: 'new'; elem: 'int' | 'float'; len: Expr }
);

export type Stmt = Span & (
  | { k: 'let'; name: string; mut: boolean; ann?: Ty; init: Expr; sym?: Sym }
  | { k: 'assign'; target: Expr; op: string; value: Expr }
  | { k: 'if'; cond: Expr; then: Stmt[]; else?: Stmt[] }
  | { k: 'while'; cond: Expr; body: Stmt[] }
  | { k: 'for'; name: string; lo: Expr; hi: Expr; body: Stmt[]; sym?: Sym }
  | { k: 'break' } | { k: 'continue' }
  | { k: 'return'; value?: Expr }
  | { k: 'expr'; e: Expr }
);

/** Un símbolo resuelto. Dos variables con el mismo nombre en ámbitos distintos son dos Sym. */
export interface Sym { name: string; ty: Ty; mut: boolean; global: boolean }

export interface Param { name: string; ty: Ty; from: number; to: number; sym?: Sym }
export interface Fn extends Span { name: string; params: Param[]; ret: Ty; body: Stmt[]; nameFrom: number; nameTo: number }
export type LetStmt = Extract<Stmt, { k: 'let' }>;
export interface Program { fns: Fn[]; globals: LetStmt[] }
