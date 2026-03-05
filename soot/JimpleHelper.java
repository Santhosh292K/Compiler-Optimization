import org.objectweb.asm.*;
import org.objectweb.asm.tree.*;
import org.objectweb.asm.util.*;
import java.io.*;
import java.nio.file.*;
import java.util.*;

/**
 * JimpleHelper – Reads a compiled .class file and outputs Jimple-style
 * Three-Address Code (TAC) using the ASM library.
 *
 * Output format is modelled after Soot's Jimple IR:
 *   <type> <var> = <expr>;
 *   goto L<n>;
 *   if <cond> goto L<n>;
 *   return <var>;
 *   etc.
 *
 * Usage:
 *   java -cp asm.jar:. JimpleHelper <classDir> <ClassName> [methodFilter]
 */
public class JimpleHelper {

    public static void main(String[] args) throws Exception {
        if (args.length < 2) {
            System.err.println("Usage: JimpleHelper <classDir> <ClassName> [methodName]");
            System.exit(1);
        }
        String classDir    = args[0];
        String className   = args[1];
        String methodFilter = args.length >= 3 ? args[2] : null;

        // Find the .class file
        File dir = new File(classDir);
        String fileName = className.replace('.', File.separatorChar) + ".class";
        File classFile = new File(dir, fileName);
        if (!classFile.exists()) {
            System.err.println("Class file not found: " + classFile.getAbsolutePath());
            System.exit(2);
        }

        byte[] bytes = Files.readAllBytes(classFile.toPath());
        ClassReader cr = new ClassReader(bytes);
        ClassNode cn = new ClassNode();
        cr.accept(cn, ClassReader.EXPAND_FRAMES);

        for (MethodNode mn : cn.methods) {
            if (methodFilter != null && !mn.name.equals(methodFilter)) continue;
            if ("<init>".equals(mn.name) || "<clinit>".equals(mn.name)) {
                if (methodFilter == null) continue; // skip constructors unless explicitly requested
            }
            printMethod(cn.name.replace('/', '.'), mn);
            System.out.println();
        }
    }

    static void printMethod(String cls, MethodNode mn) {
        // Parse descriptor to get return type and param types
        Type methodType = Type.getMethodType(mn.desc);
        Type[] params   = methodType.getArgumentTypes();
        Type   retType  = methodType.getReturnType();

        String modFlags = accFlags(mn.access);
        StringBuilder sig = new StringBuilder();
        sig.append(modFlags).append(typeName(retType)).append(" ").append(mn.name).append("(");
        for (int i = 0; i < params.length; i++) {
            if (i > 0) sig.append(", ");
            sig.append(typeName(params[i])).append(" p").append(i + 1);
        }
        sig.append(")");

        System.out.println("=== Jimple: " + sig + " ===");

        if (mn.instructions == null || mn.instructions.size() == 0) {
            System.out.println("  // (abstract or native)");
            System.out.println("=== END " + mn.name + " ===");
            return;
        }

        // Build label map: instruction index → label name
        Map<AbstractInsnNode, String> labels = new LinkedHashMap<>();
        int labelIdx = 0;
        for (AbstractInsnNode node : mn.instructions) {
            if (node instanceof LabelNode) {
                labels.put(node, "L" + labelIdx++);
            }
        }

        // Collect local variable names
        Map<Integer, String> localNames = new HashMap<>();
        if (mn.localVariables != null) {
            for (LocalVariableNode lv : mn.localVariables) {
                localNames.put(lv.index, lv.name);
            }
        }

        // Track a simple stack model to build 3-address assignments
        Deque<String> stack = new ArrayDeque<>();
        int tempCount = 0;

        for (AbstractInsnNode node : mn.instructions) {
            if (node instanceof LabelNode) {
                String lbl = labels.get(node);
                if (lbl != null) System.out.println(lbl + ":");
                continue;
            }
            if (node instanceof LineNumberNode || node instanceof FrameNode) {
                continue;
            }

            int op = node.getOpcode();
            String line = decompile(node, op, stack, localNames, labels, mn, new int[]{tempCount});
            // extract updated tempCount through side-effects tracked in array
            if (line != null && !line.isEmpty()) {
                for (String l : line.split("\n")) {
                    if (!l.isEmpty()) System.out.println("  " + l + ";");
                }
            }
        }
        System.out.println("=== END " + mn.name + " ===");
    }

    static String decompile(AbstractInsnNode node, int op,
                             Deque<String> stack,
                             Map<Integer, String> locals,
                             Map<AbstractInsnNode, String> labels,
                             MethodNode mn,
                             int[] tempCtr) {
        // ── Constants / literals ────────────────────────────────────────────
        if (node instanceof InsnNode) {
            switch (op) {
                case Opcodes.ICONST_M1: stack.push("-1"); return null;
                case Opcodes.ICONST_0:  stack.push("0");  return null;
                case Opcodes.ICONST_1:  stack.push("1");  return null;
                case Opcodes.ICONST_2:  stack.push("2");  return null;
                case Opcodes.ICONST_3:  stack.push("3");  return null;
                case Opcodes.ICONST_4:  stack.push("4");  return null;
                case Opcodes.ICONST_5:  stack.push("5");  return null;
                case Opcodes.LCONST_0:  stack.push("0L"); return null;
                case Opcodes.LCONST_1:  stack.push("1L"); return null;
                case Opcodes.FCONST_0:  stack.push("0.0f"); return null;
                case Opcodes.FCONST_1:  stack.push("1.0f"); return null;
                case Opcodes.FCONST_2:  stack.push("2.0f"); return null;
                case Opcodes.DCONST_0:  stack.push("0.0"); return null;
                case Opcodes.DCONST_1:  stack.push("1.0"); return null;
                case Opcodes.ACONST_NULL: stack.push("null"); return null;
                // Arithmetic
                case Opcodes.IADD: case Opcodes.LADD: case Opcodes.FADD: case Opcodes.DADD:
                    return binop(stack, "+", typeForOp(op), tempCtr);
                case Opcodes.ISUB: case Opcodes.LSUB: case Opcodes.FSUB: case Opcodes.DSUB:
                    return binop(stack, "-", typeForOp(op), tempCtr);
                case Opcodes.IMUL: case Opcodes.LMUL: case Opcodes.FMUL: case Opcodes.DMUL:
                    return binop(stack, "*", typeForOp(op), tempCtr);
                case Opcodes.IDIV: case Opcodes.LDIV: case Opcodes.FDIV: case Opcodes.DDIV:
                    return binop(stack, "/", typeForOp(op), tempCtr);
                case Opcodes.IREM: case Opcodes.LREM: case Opcodes.FREM: case Opcodes.DREM:
                    return binop(stack, "%", typeForOp(op), tempCtr);
                case Opcodes.ISHL: case Opcodes.LSHL: return binop(stack, "<<", "int", tempCtr);
                case Opcodes.ISHR: case Opcodes.LSHR: return binop(stack, ">>", "int", tempCtr);
                case Opcodes.IUSHR: case Opcodes.LUSHR: return binop(stack, ">>>", "int", tempCtr);
                case Opcodes.IAND: case Opcodes.LAND: return binop(stack, "&", "int", tempCtr);
                case Opcodes.IOR:  case Opcodes.LOR:  return binop(stack, "|", "int", tempCtr);
                case Opcodes.IXOR: case Opcodes.LXOR: return binop(stack, "^", "int", tempCtr);
                case Opcodes.INEG: case Opcodes.LNEG: case Opcodes.FNEG: case Opcodes.DNEG: {
                    String v = stackPop(stack, "?");
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return typeForOp(op) + " " + t + " = -" + v;
                }
                case Opcodes.I2L: case Opcodes.I2F: case Opcodes.I2D:
                case Opcodes.L2I: case Opcodes.L2F: case Opcodes.L2D:
                case Opcodes.F2I: case Opcodes.F2L: case Opcodes.F2D:
                case Opcodes.D2I: case Opcodes.D2L: case Opcodes.D2F:
                case Opcodes.I2B: case Opcodes.I2C: case Opcodes.I2S: {
                    String v = stackPop(stack, "?");
                    String castType = castTarget(op);
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return castType + " " + t + " = (" + castType + ") " + v;
                }
                case Opcodes.IRETURN: case Opcodes.LRETURN:
                case Opcodes.FRETURN: case Opcodes.DRETURN:
                case Opcodes.ARETURN:
                    return "return " + stackPop(stack, "?");
                case Opcodes.RETURN:
                    return "return";
                case Opcodes.ARRAYLENGTH: {
                    String arr = stackPop(stack, "arr");
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return "int " + t + " = lengthof " + arr;
                }
                case Opcodes.ATHROW: {
                    return "throw " + stackPop(stack, "exc");
                }
                case Opcodes.POP: case Opcodes.POP2:
                    stackPop(stack, "_ignored");
                    return null;
                case Opcodes.DUP: case Opcodes.DUP_X1: case Opcodes.DUP_X2:
                case Opcodes.DUP2: case Opcodes.DUP2_X1: case Opcodes.DUP2_X2:
                    if (!stack.isEmpty()) { String top = stack.peek(); stack.push(top); }
                    return null;
                case Opcodes.SWAP:
                    if (stack.size() >= 2) {
                        String a = stack.pop(); String b = stack.pop();
                        stack.push(a); stack.push(b);
                    }
                    return null;
                case Opcodes.BASTORE: case Opcodes.CASTORE: case Opcodes.SASTORE:
                case Opcodes.IASTORE: case Opcodes.LASTORE: case Opcodes.FASTORE:
                case Opcodes.DASTORE: case Opcodes.AASTORE: {
                    String val = stackPop(stack, "val");
                    String idx = stackPop(stack, "idx");
                    String arr = stackPop(stack, "arr");
                    return arr + "[" + idx + "] = " + val;
                }
                case Opcodes.BALOAD: case Opcodes.CALOAD: case Opcodes.SALOAD:
                case Opcodes.IALOAD: case Opcodes.LALOAD: case Opcodes.FALOAD:
                case Opcodes.DALOAD: case Opcodes.AALOAD: {
                    String idx = stackPop(stack, "idx");
                    String arr = stackPop(stack, "arr");
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return "? " + t + " = " + arr + "[" + idx + "]";
                }
                case Opcodes.MONITORENTER: return "entermonitor " + stackPop(stack, "obj");
                case Opcodes.MONITOREXIT:  return "exitmonitor "  + stackPop(stack, "obj");
            }
        }

        // ── Int constants ───────────────────────────────────────────────────
        if (node instanceof IntInsnNode ii) {
            stack.push(String.valueOf(ii.operand));
            return null;
        }

        // ── LDC (string/class/numeric constant) ─────────────────────────────
        if (node instanceof LdcInsnNode ldc) {
            String val;
            if (ldc.cst instanceof String s) val = "\"" + s + "\"";
            else                              val = String.valueOf(ldc.cst);
            stack.push(val);
            return null;
        }

        // ── local variable load/store ────────────────────────────────────────
        if (node instanceof VarInsnNode vi) {
            String localName = locals.getOrDefault(vi.var, "v" + vi.var);
            switch (op) {
                case Opcodes.ILOAD: case Opcodes.LLOAD:
                case Opcodes.FLOAD: case Opcodes.DLOAD: case Opcodes.ALOAD:
                    stack.push(localName); return null;
                case Opcodes.ISTORE: case Opcodes.LSTORE:
                case Opcodes.FSTORE: case Opcodes.DSTORE: case Opcodes.ASTORE: {
                    String rhs = stackPop(stack, "?");
                    String type = storeType(op);
                    // avoid self-assignment
                    if (rhs.equals(localName)) return null;
                    return type + " " + localName + " = " + rhs;
                }
            }
        }

        // ── IINC ────────────────────────────────────────────────────────────
        if (node instanceof IincInsnNode inc) {
            String local = locals.getOrDefault(inc.var, "v" + inc.var);
            int amt = inc.incr;
            if (amt >= 0) return local + " = " + local + " + " + amt;
            else          return local + " = " + local + " - " + Math.abs(amt);
        }

        // ── Field access ─────────────────────────────────────────────────────
        if (node instanceof FieldInsnNode fi) {
            String owner = fi.owner.replace('/', '.');
            String field = owner + "." + fi.name;
            switch (op) {
                case Opcodes.GETSTATIC: {
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return typeName(Type.getType(fi.desc)) + " " + t + " = " + field;
                }
                case Opcodes.PUTSTATIC: {
                    String v = stackPop(stack, "?");
                    return field + " = " + v;
                }
                case Opcodes.GETFIELD: {
                    String obj = stackPop(stack, "this");
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return typeName(Type.getType(fi.desc)) + " " + t + " = " + obj + "." + fi.name;
                }
                case Opcodes.PUTFIELD: {
                    String v   = stackPop(stack, "?");
                    String obj = stackPop(stack, "this");
                    return obj + "." + fi.name + " = " + v;
                }
            }
        }

        // ── Method calls ─────────────────────────────────────────────────────
        if (node instanceof MethodInsnNode mi) {
            Type[] argTypes = Type.getArgumentTypes(mi.desc);
            Type   retT     = Type.getReturnType(mi.desc);
            List<String> argVals = new ArrayList<>();
            for (int i = argTypes.length - 1; i >= 0; i--) argVals.add(0, stackPop(stack, "a" + i));
            String obj = (op == Opcodes.INVOKESTATIC) ? null : stackPop(stack, "obj");
            String shortName = mi.owner.replace('/', '.') + "." + mi.name;
            String callExpr  = shortName + "(" + String.join(", ", argVals) + ")";
            if (retT.getSort() == Type.VOID) {
                return (obj != null ? obj + ".<" + callExpr + ">" : callExpr);
            } else {
                String t = "t" + (++tempCtr[0]);
                stack.push(t);
                String prefix = obj != null ? obj + ".<" : "";
                String suffix = obj != null ? ">" : "";
                return typeName(retT) + " " + t + " = " + prefix + callExpr + suffix;
            }
        }

        // ── Jumps / branches ─────────────────────────────────────────────────
        if (node instanceof JumpInsnNode ji) {
            String target = labels.getOrDefault(ji.label, "L?");
            switch (op) {
                case Opcodes.GOTO: return "goto " + target;
                case Opcodes.IFEQ: return "if " + stackPop(stack, "v") + " == 0 goto " + target;
                case Opcodes.IFNE: return "if " + stackPop(stack, "v") + " != 0 goto " + target;
                case Opcodes.IFLT: return "if " + stackPop(stack, "v") + " < 0 goto "  + target;
                case Opcodes.IFGE: return "if " + stackPop(stack, "v") + " >= 0 goto " + target;
                case Opcodes.IFGT: return "if " + stackPop(stack, "v") + " > 0 goto "  + target;
                case Opcodes.IFLE: return "if " + stackPop(stack, "v") + " <= 0 goto " + target;
                case Opcodes.IFNULL:    return "if " + stackPop(stack, "v") + " == null goto " + target;
                case Opcodes.IFNONNULL: return "if " + stackPop(stack, "v") + " != null goto " + target;
                case Opcodes.IF_ICMPEQ: { String r=stackPop(stack,"r"),l=stackPop(stack,"l"); return "if "+l+" == "+r+" goto "+target; }
                case Opcodes.IF_ICMPNE: { String r=stackPop(stack,"r"),l=stackPop(stack,"l"); return "if "+l+" != "+r+" goto "+target; }
                case Opcodes.IF_ICMPLT: { String r=stackPop(stack,"r"),l=stackPop(stack,"l"); return "if "+l+" < "+r+" goto "+target; }
                case Opcodes.IF_ICMPGE: { String r=stackPop(stack,"r"),l=stackPop(stack,"l"); return "if "+l+" >= "+r+" goto "+target; }
                case Opcodes.IF_ICMPGT: { String r=stackPop(stack,"r"),l=stackPop(stack,"l"); return "if "+l+" > "+r+" goto "+target; }
                case Opcodes.IF_ICMPLE: { String r=stackPop(stack,"r"),l=stackPop(stack,"l"); return "if "+l+" <= "+r+" goto "+target; }
                case Opcodes.IF_ACMPEQ: { String r=stackPop(stack,"r"),l=stackPop(stack,"l"); return "if "+l+" == "+r+" goto "+target; }
                case Opcodes.IF_ACMPNE: { String r=stackPop(stack,"r"),l=stackPop(stack,"l"); return "if "+l+" != "+r+" goto "+target; }
            }
        }

        // ── Type instructions ─────────────────────────────────────────────────
        if (node instanceof TypeInsnNode ti) {
            String cls = ti.desc.replace('/', '.');
            switch (op) {
                case Opcodes.NEW: {
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return cls + " " + t + " = new " + cls;
                }
                case Opcodes.CHECKCAST: {
                    String v = stackPop(stack, "?");
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return cls + " " + t + " = (" + cls + ") " + v;
                }
                case Opcodes.INSTANCEOF: {
                    String v = stackPop(stack, "?");
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return "int " + t + " = " + v + " instanceof " + cls;
                }
                case Opcodes.ANEWARRAY: {
                    String cnt = stackPop(stack, "cnt");
                    String t = "t" + (++tempCtr[0]);
                    stack.push(t);
                    return cls + "[] " + t + " = new " + cls + "[" + cnt + "]";
                }
            }
        }

        // ── Multianewarray ─────────────────────────────────────────────────
        if (node instanceof MultiANewArrayInsnNode ma) {
            List<String> dims = new ArrayList<>();
            for (int i = 0; i < ma.dims; i++) dims.add(0, stackPop(stack, "d" + i));
            String t = "t" + (++tempCtr[0]);
            stack.push(t);
            return ma.desc + " " + t + " = new " + ma.desc + dims;
        }

        return null; // unknown opcode — skip
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    static String binop(Deque<String> stack, String op, String type, int[] ctr) {
        String r = stackPop(stack, "r");
        String l = stackPop(stack, "l");
        String t = "t" + (++ctr[0]);
        stack.push(t);
        return type + " " + t + " = " + l + " " + op + " " + r;
    }

    static String stackPop(Deque<String> stack, String fallback) {
        return stack.isEmpty() ? fallback : stack.pop();
    }

    static String typeForOp(int op) {
        if (op >= Opcodes.LADD && op <= Opcodes.LXOR) return "long";
        if (op >= Opcodes.FADD && op <= Opcodes.FREM) return "float";
        if (op >= Opcodes.DADD && op <= Opcodes.DREM) return "double";
        return "int";
    }

    static String storeType(int op) {
        switch (op) {
            case Opcodes.LSTORE: return "long";
            case Opcodes.FSTORE: return "float";
            case Opcodes.DSTORE: return "double";
            case Opcodes.ASTORE: return "Object";
            default:             return "int";
        }
    }

    static String castTarget(int op) {
        switch (op) {
            case Opcodes.I2L: case Opcodes.F2L: case Opcodes.D2L: return "long";
            case Opcodes.I2F: case Opcodes.L2F: case Opcodes.D2F: return "float";
            case Opcodes.I2D: case Opcodes.L2D: case Opcodes.F2D: return "double";
            case Opcodes.L2I: case Opcodes.F2I: case Opcodes.D2I: return "int";
            case Opcodes.I2B: return "byte";
            case Opcodes.I2C: return "char";
            case Opcodes.I2S: return "short";
            default: return "int";
        }
    }

    static String typeName(Type t) {
        switch (t.getSort()) {
            case Type.VOID:    return "void";
            case Type.BOOLEAN: return "boolean";
            case Type.CHAR:    return "char";
            case Type.BYTE:    return "byte";
            case Type.SHORT:   return "short";
            case Type.INT:     return "int";
            case Type.LONG:    return "long";
            case Type.FLOAT:   return "float";
            case Type.DOUBLE:  return "double";
            case Type.OBJECT:  return t.getInternalName().replace('/', '.');
            case Type.ARRAY:   return typeName(t.getElementType()) + "[]";
            default:           return t.getDescriptor();
        }
    }

    static String accFlags(int access) {
        StringBuilder sb = new StringBuilder();
        if ((access & Opcodes.ACC_PUBLIC)    != 0) sb.append("public ");
        if ((access & Opcodes.ACC_PROTECTED) != 0) sb.append("protected ");
        if ((access & Opcodes.ACC_PRIVATE)   != 0) sb.append("private ");
        if ((access & Opcodes.ACC_STATIC)    != 0) sb.append("static ");
        if ((access & Opcodes.ACC_FINAL)     != 0) sb.append("final ");
        return sb.toString();
    }
}
