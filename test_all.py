#!/usr/bin/env python3
"""Comprehensive test for all 16 optimizers in MiniCompiler."""
import json, sys, subprocess, urllib.request

BASE = "http://localhost:3000"

# ── Test cases per optimizer ─────────────────────────────────────────────────
C_CODE_ALL = r"""
#include <stdio.h>

int add(int x, int y) { return x + y; }
int square(int n) { return n * n; }

int main() {
    int a = 5;
    int b = a + 0;
    int c = b * 1;
    int d = 3 * 4;
    int e = a * 8;
    int f = a;
    int g = f + 2;
    int h = a + 2;
    int unused = 99;
    int sum1 = add(a, 3);
    int r;
    int i;
    for (i = 0; i < 10; i++) {
        int inv = a * 2;
        r = i * 4;
    }
    int s1 = 0, s2 = 0;
    for (i = 0; i < 5; i++) s1 += i;
    for (i = 0; i < 5; i++) s2 += i * 2;
    if (1 == 0) { printf("unreachable"); }
    printf("%d\n", r);
    return 0;
}
"""

JAVA_CODE_ALL = r"""
public class Main {
    public static int add(int x, int y) { return x + y; }
    public static int square(int n) { return n * n; }
    public static void main(String[] args) {
        int a = 5;
        int b = a + 0;
        int c = b * 1;
        int d = 3 * 4;
        int e = a * 8;
        int f = a;
        int g = f + 2;
        int h = a + 2;
        int unused = 99;
        int sum1 = add(a, 3);
        int r = 0;
        for (int i = 0; i < 10; i++) {
            int inv = a * 2;
            r = i * 4;
        }
        int s1 = 0, s2 = 0;
        for (int i = 0; i < 5; i++) s1 += i;
        for (int i = 0; i < 5; i++) s2 += i * 2;
        if (1 == 0) { System.out.println("unreachable"); }
        System.out.println(r);
    }
}
"""

TECHNIQUES = [
    ("constant-propagation", "Constant Propagation"),
    ("constant-folding",     "Constant Folding"),
    ("algebraic-simplification", "Algebraic Simplification"),
    ("strength-reduction",   "Strength Reduction"),
    ("copy-propagation",     "Copy Propagation"),
    ("cse",                  "CSE"),
    ("unreachable-code",     "Unreachable Code Elimination"),
    ("dead-code",            "Dead Code Elimination"),
    ("licm",                 "LICM"),
    ("induction-var",        "Induction Variable Elimination"),
    ("strength-reduction-loops", "Strength Reduction in Loops"),
    ("loop-unrolling",       "Loop Unrolling"),
    ("loop-peeling",         "Loop Peeling"),
    ("loop-fusion",          "Loop Fusion"),
    ("function-inlining",    "Function Inlining"),
    ("function-cloning",     "Function Cloning"),
]

def post(path, body):
    data = json.dumps(body).encode()
    req = urllib.request.Request(f"{BASE}{path}", data=data,
                                  headers={"Content-Type":"application/json"},
                                  method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())
    except Exception as e:
        return {"error": str(e)}

def test_individual(lang, code):
    print(f"\n{'='*60}")
    print(f"INDIVIDUAL TECHNIQUE — {lang.upper()}")
    print('='*60)
    passes = 0
    fails = []
    for tid, name in TECHNIQUES:
        d = post("/api/pipeline", {"code": code, "language": lang, "technique": tid})
        if "error" in d and d["error"]:
            print(f"  ✗ #{TECHNIQUES.index((tid,name))+1:2d} {name:<38} ERROR: {d['error'][:60]}")
            fails.append(name)
        else:
            changed = d.get("optimization",{}).get("changed",[])
            desc_ok = bool(d.get("optimization",{}).get("description",""))
            tac_ok  = bool(d.get("tac"))
            asm_ok = bool(d.get("target",{}).get("O0",{}).get("asm")) if lang == "c" else bool(d.get("target",{}).get("java",{}).get("bytecode") or d.get("target",{}).get("java",{}).get("error") == None)
            status = "CHANGED" if changed else "no change"
            bmark = "✓" if (tac_ok and desc_ok) else "!"
            print(f"  {bmark} #{TECHNIQUES.index((tid,name))+1:2d} {name:<38} [{status}]  TAC:{tac_ok}  {'ASM' if lang=='c' else 'JVM'}:{asm_ok}")
            passes += 1
    print(f"\n  Result: {passes}/16 responded, {len(fails)} errors")
    if fails: print(f"  Failed: {', '.join(fails)}")
    return fails

def test_chain(lang, code):
    print(f"\n{'='*60}")
    print(f"FULL CHAIN — {lang.upper()}")
    print('='*60)
    d = post("/api/full-pipeline", {"code": code, "language": lang})
    if "error" in d and d["error"]:
        print(f"  ✗ Chain ERROR: {d['error']}")
        return
    steps = d.get("steps", [])
    changed_steps = [s for s in steps if s["hadChanges"]]
    print(f"  Steps total: {len(steps)}/16")
    print(f"  Steps applied: {len(changed_steps)}")
    for s in changed_steps:
        print(f"    #{s['num']:2d} {s['name']}")
    fin = d.get("finalTac", [])
    print(f"  Final TAC lines: {len(fin)}")

    if lang == "c":
        target = d.get("target", {})
        for lv in ["O0","O1","O2","O3","Os"]:
            r = target.get(lv,{})
            ok = bool(r.get("asm"))
            err = r.get("error","")[:80] if r.get("error") else ""
            print(f"  GCC -{lv}: {'✓' if ok else '✗'}  {err}")
    else:
        jr = d.get("target",{}).get("java",{})
        print(f"  JVM bytecode: {'✓' if jr.get('bytecode') else '✗'}  {(jr.get('error') or '')[:80]}")

# ── Run tests ─────────────────────────────────────────────────────────────────
print("MiniCompiler – Comprehensive 16-Optimizer Test")
print(f"Testing against {BASE}\n")

c_individual_fails  = test_individual("c",    C_CODE_ALL)
java_individual_fails = test_individual("java", JAVA_CODE_ALL)
test_chain("c",    C_CODE_ALL)
test_chain("java", JAVA_CODE_ALL)

print("\n\nSUMMARY")
print("="*60)
total_fails = len(c_individual_fails) + len(java_individual_fails)
print(f"Individual C    : {16 - len(c_individual_fails)}/16 ok")
print(f"Individual Java : {16 - len(java_individual_fails)}/16 ok")
if total_fails == 0:
    print("All tests passed!")
else:
    all_fails = set(c_individual_fails + java_individual_fails)
    print(f"Needs fix: {', '.join(all_fails)}")
