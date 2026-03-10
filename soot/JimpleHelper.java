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
 * Output format follows Soot's Jimple IR:
 *   <type> <var> = <expr>;
 *   goto L<n>;
 *   if <cond> goto L<n>;
 *   return <var>;
 *   etc.
 *
 * Usage:
 *   java -cp asm.jar:asm-tree.jar:asm-util.jar:. JimpleHelper <classDir> <ClassName> [methodFilter]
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
                if (methodFilter == null) continue;
            }
            printMethod(cn.name.replace('/', '.'), mn);
            System.out.println();
        }
    }

    static void printMethod(String cls, MethodNode mn) {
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

        // Build label map: LabelNode → label name
        Map<AbstractInsnNode, String> labels = new LinkedHashMap<>();
        int labelIdx = 0;
        for (AbstractInsnNode node : mn.instructions) {
            if (node instanceof LabelNode) {
                labels.put(node, "L" + labelIdx++);
            }
        }

        // Collect local variable names from debug table
        Map<Integer, String> localNames = new HashMap<>();
        if (mn.localVariables != null) {
            for (LocalVariableNode lv : mn.localVariables) {
                localNames.put(lv.index, lv.name);
            }
        }

        // Local variable type table (for proper type names on ASTORE etc.)
        Map<Integer, String> localTypes = new HashMap<>();
        if (mn.localVariables != null) {
            for (LocalVariableNode lv : mn.localVariables) {
                localTypes.put(lv.index, typeName(Type.getType(lv.desc)));
            }
        }

        // Single shared stack for this method
        Deque<String> stack = new ArrayDeque<>();

        // Single shared temp counter for this method — MUST be outside the loop
        int[] tempCtr = {0};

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
            String line = decompile(node, op, stack, localNames, localTypes, labels, mn, tempCtr);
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
                             Map<Integer, String> localTypes,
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

                // Arithmetic — use typeForOp for each opcode explicitly
                case Opcodes.IADD: return binop(stack, "+", "int", tempCtr);
                case Opcodes.LADD: return binop(stack, "+", "long", tempCtr);
                case Opcodes.FADD: return binop(stack, "+", "float", tempCtr);
                case Opcodes.DADD: return binop(stack, "+", "double", tempCtr);
                case Opcodes.ISUB: return binop(stack, "-", "int", tempCtr);
                case Opcodes.LSUB: return binop(stack, "-", "long", tempCtr);
                case Opcodes.FSUB: return binop(stack, "-", "float", tempCtr);
                case Opcodes.DSUB: return binop(stack, "-", "double", tempCtr);
                case Opcodes.IMUL: return binop(stack, "*", "int", tempCtr);
                case Opcodes.LMUL: return binop(stack, "*", "long", tempCtr);
                case Opcodes.FMUL: return binop(stack, "*", "float", tempCtr);
                case Opcodes.DMUL: return binop(stack, "*", "double", tempCtr);
                case Opcodes.IDIV: return binop(stack, "/", "int", tempCtr);
                case Opcodes.LDIV: return binop(stack, "/", "long", tempCtr);
                case Opcodes.FDIV: return binop(stack, "/", "float", tempCtr);
                case Opcodes.DDIV: return binop(stack, "/", "double", tempCtr);
                case Opcodes.IREM: return binop(stack, "%", "int", tempCtr);
                case Opcodes.LREM: return binop(stack, "%", "long", tempCtr);
                case Opcodes.FREM: return binop(stack, "%", "float", tempCtr);
                case Opcodes.DREM: return binop(stack, "%", "double", tempCtr);
                case Opcodes.ISHL: case Opcodes.LSHL: return binop(stack, "<<", "int", tempCtr);
                case Opcodes.ISHR: case Opcodes.LSHR: return binop(stack, ">>", "int", tempCtr);
                case Opcodes.IUSHR: case Opcodes.LUSHR: return binop(stack, ">>>", "int", tempCtr);
                case Opcodes.IAND: case Opcodes.LAND: return binop(stack, "&", "int", tempCtr);
                case Opcodes.IOR:  case Opcodes.LOR:  return binop(stack, "|", "int", tempCtr);
                case Opcodes.IXOR: case Opcodes.LXOR: return binop(stack, "^", "int", tempCtr);

                case Opcodes.INEG: case Opcodes.LNEG: case Opcodes.FNEG: case Opcodes.DNEG: {
                    String v = stackPop(stack, "?");
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return typeForOp(op) + " " + tp + " = -" + v;
                }

                // Conversions
                case Opcodes.I2L: case Opcodes.I2F: case Opcodes.I2D:
                case Opcodes.L2I: case Opcodes.L2F: case Opcodes.L2D:
                case Opcodes.F2I: case Opcodes.F2L: case Opcodes.F2D:
                case Opcodes.D2I: case Opcodes.D2L: case Opcodes.D2F:
                case Opcodes.I2B: case Opcodes.I2C: case Opcodes.I2S: {
                    String v = stackPop(stack, "?");
                    String castType = castTarget(op);
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return castType + " " + tp + " = (" + castType + ") " + v;
                }

                case Opcodes.IRETURN: case Opcodes.LRETURN:
                case Opcodes.FRETURN: case Opcodes.DRETURN:
                case Opcodes.ARETURN:
                    return "return " + stackPop(stack, "?");
                case Opcodes.RETURN:
                    return "return";

                case Opcodes.ARRAYLENGTH: {
                    String arr = stackPop(stack, "arr");
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return "int " + tp + " = lengthof " + arr;
                }
                case Opcodes.ATHROW: {
                    return "throw " + stackPop(stack, "exc");
                }
                case Opcodes.POP: case Opcodes.POP2:
                    stackPop(stack, "_");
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

                // Array stores: arr[idx] = val
                case Opcodes.BASTORE: case Opcodes.CASTORE: case Opcodes.SASTORE:
                case Opcodes.IASTORE: case Opcodes.LASTORE: case Opcodes.FASTORE:
                case Opcodes.DASTORE: case Opcodes.AASTORE: {
                    String val = stackPop(stack, "val");
                    String idx = stackPop(stack, "idx");
                    String arr = stackPop(stack, "arr");
                    return arr + "[" + idx + "] = " + val;
                }
                // Array loads: t = arr[idx]
                case Opcodes.BALOAD: case Opcodes.CALOAD: case Opcodes.SALOAD:
                case Opcodes.IALOAD: case Opcodes.LALOAD: case Opcodes.FALOAD:
                case Opcodes.DALOAD: case Opcodes.AALOAD: {
                    String idx = stackPop(stack, "idx");
                    String arr = stackPop(stack, "arr");
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return arrayElemType(op) + " " + tp + " = " + arr + "[" + idx + "]";
                }

                case Opcodes.MONITORENTER: return "entermonitor " + stackPop(stack, "obj");
                case Opcodes.MONITOREXIT:  return "exitmonitor "  + stackPop(stack, "obj");

                // LCMP, FCMPL, FCMPG, DCMPL, DCMPG → comparison result on stack
                case Opcodes.LCMP: case Opcodes.FCMPL: case Opcodes.FCMPG:
                case Opcodes.DCMPL: case Opcodes.DCMPG: {
                    String r = stackPop(stack, "r");
                    String l = stackPop(stack, "l");
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return "int " + tp + " = " + l + " cmp " + r;
                }
            }
        }

        // ── BIPUSH / SIPUSH ─────────────────────────────────────────────────
        if (node instanceof IntInsnNode ii) {
            if (op == Opcodes.NEWARRAY) {
                // NEWARRAY: create a primitive array. Operand is the array type code.
                String elemType = newArrayType(ii.operand);
                String cnt = stackPop(stack, "cnt");
                String tp = "t" + (++tempCtr[0]);
                stack.push(tp);
                return elemType + "[] " + tp + " = newarray " + elemType + "[" + cnt + "]";
            } else {
                // BIPUSH or SIPUSH — push integer literal
                stack.push(String.valueOf(ii.operand));
                return null;
            }
        }

        // ── LDC (string / class / numeric constant) ─────────────────────────
        if (node instanceof LdcInsnNode ldc) {
            String val;
            if (ldc.cst instanceof String s)  val = "\"" + s + "\"";
            else if (ldc.cst instanceof Type)  val = ((Type) ldc.cst).getClassName() + ".class";
            else                               val = String.valueOf(ldc.cst);
            stack.push(val);
            return null;
        }

        // ── Local variable load / store ──────────────────────────────────────
        if (node instanceof VarInsnNode vi) {
            String localName = locals.getOrDefault(vi.var, "v" + vi.var);
            switch (op) {
                case Opcodes.ILOAD: case Opcodes.LLOAD:
                case Opcodes.FLOAD: case Opcodes.DLOAD: case Opcodes.ALOAD:
                    stack.push(localName); return null;
                case Opcodes.ISTORE: case Opcodes.LSTORE:
                case Opcodes.FSTORE: case Opcodes.DSTORE: case Opcodes.ASTORE: {
                    String rhs = stackPop(stack, "?");
                    // avoid self-assignment (e.g. v0 = v0)
                    if (rhs.equals(localName)) return null;
                    // Use the declared type from the local variable table;
                    // fall back to generic store type if not available.
                    String type = localTypes.getOrDefault(vi.var, storeType(op));
                    return type + " " + localName + " = " + rhs;
                }
                case Opcodes.RET: return "ret " + localName;
            }
        }

        // ── IINC ─────────────────────────────────────────────────────────────
        if (node instanceof IincInsnNode inc) {
            String local = locals.getOrDefault(inc.var, "v" + inc.var);
            int amt = inc.incr;
            if (amt >= 0) return local + " = " + local + " + " + amt;
            else          return local + " = " + local + " - " + Math.abs(amt);
        }

        // ── Field access ──────────────────────────────────────────────────────
        if (node instanceof FieldInsnNode fi) {
            String owner = fi.owner.replace('/', '.');
            String field = owner + "." + fi.name;
            switch (op) {
                case Opcodes.GETSTATIC: {
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return typeName(Type.getType(fi.desc)) + " " + tp + " = " + field;
                }
                case Opcodes.PUTSTATIC: {
                    String v = stackPop(stack, "?");
                    return field + " = " + v;
                }
                case Opcodes.GETFIELD: {
                    String obj = stackPop(stack, "this");
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return typeName(Type.getType(fi.desc)) + " " + tp + " = " + obj + "." + fi.name;
                }
                case Opcodes.PUTFIELD: {
                    String v   = stackPop(stack, "?");
                    String obj = stackPop(stack, "this");
                    return obj + "." + fi.name + " = " + v;
                }
            }
        }

        // ── Method calls ──────────────────────────────────────────────────────
        if (node instanceof MethodInsnNode mi) {
            Type[] argTypes = Type.getArgumentTypes(mi.desc);
            Type   retT     = Type.getReturnType(mi.desc);

            // Pop args in reverse order of declaration
            List<String> argVals = new ArrayList<>();
            for (int i = argTypes.length - 1; i >= 0; i--) argVals.add(0, stackPop(stack, "a" + i));

            boolean isStatic = (op == Opcodes.INVOKESTATIC);
            String obj = isStatic ? null : stackPop(stack, "obj");

            String shortName = mi.owner.replace('/', '.') + "." + mi.name;
            String callExpr  = shortName + "(" + String.join(", ", argVals) + ")";

            if (retT.getSort() == Type.VOID) {
                // void call — emit as statement with optional receiver
                if (obj != null) return obj + "." + mi.name + "(" + String.join(", ", argVals) + ")";
                return callExpr;
            } else {
                // non-void — assign result to temp
                String tp = "t" + (++tempCtr[0]);
                stack.push(tp);
                if (obj != null) {
                    return typeName(retT) + " " + tp + " = " + obj + "." + mi.name + "(" + String.join(", ", argVals) + ")";
                }
                return typeName(retT) + " " + tp + " = " + callExpr;
            }
        }

        // ── InvokeDynamic ─────────────────────────────────────────────────────
        if (node instanceof InvokeDynamicInsnNode id) {
            Type[] argTypes = Type.getArgumentTypes(id.desc);
            Type   retT     = Type.getReturnType(id.desc);
            List<String> argVals = new ArrayList<>();
            for (int i = argTypes.length - 1; i >= 0; i--) argVals.add(0, stackPop(stack, "a" + i));
            String callExpr = "invokedynamic " + id.name + "(" + String.join(", ", argVals) + ")";
            if (retT.getSort() == Type.VOID) return callExpr;
            String tp = "t" + (++tempCtr[0]);
            stack.push(tp);
            return typeName(retT) + " " + tp + " = " + callExpr;
        }

        // ── Jumps / branches ──────────────────────────────────────────────────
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
                case Opcodes.JSR: return "jsr " + target;
            }
        }

        // ── TableSwitch ───────────────────────────────────────────────────────
        if (node instanceof TableSwitchInsnNode ts) {
            String key = stackPop(stack, "key");
            StringBuilder sb = new StringBuilder("switch (" + key + ") {");
            for (int i = 0; i < ts.labels.size(); i++) {
                String lbl = labels.getOrDefault(ts.labels.get(i), "L?");
                sb.append(" case ").append(ts.min + i).append(": goto ").append(lbl).append(";");
            }
            sb.append(" default: goto ").append(labels.getOrDefault(ts.dflt, "L?")).append(" }");
            return sb.toString();
        }

        // ── LookupSwitch ──────────────────────────────────────────────────────
        if (node instanceof LookupSwitchInsnNode ls) {
            String key = stackPop(stack, "key");
            StringBuilder sb = new StringBuilder("switch (" + key + ") {");
            for (int i = 0; i < ls.keys.size(); i++) {
                String lbl = labels.getOrDefault(ls.labels.get(i), "L?");
                sb.append(" case ").append(ls.keys.get(i)).append(": goto ").append(lbl).append(";");
            }
            sb.append(" default: goto ").append(labels.getOrDefault(ls.dflt, "L?")).append(" }");
            return sb.toString();
        }

        // ── Type instructions ──────────────────────────────────────────────────
        if (node instanceof TypeInsnNode ti) {
            String cls = ti.desc.replace('/', '.');
            switch (op) {
                case Opcodes.NEW: {
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return cls + " " + tp + " = new " + cls;
                }
                case Opcodes.CHECKCAST: {
                    String v = stackPop(stack, "?");
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return cls + " " + tp + " = (" + cls + ") " + v;
                }
                case Opcodes.INSTANCEOF: {
                    String v = stackPop(stack, "?");
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return "int " + tp + " = " + v + " instanceof " + cls;
                }
                case Opcodes.ANEWARRAY: {
                    String cnt = stackPop(stack, "cnt");
                    String tp = "t" + (++tempCtr[0]);
                    stack.push(tp);
                    return cls + "[] " + tp + " = newarray " + cls + "[" + cnt + "]";
                }
            }
        }

        // ── Multianewarray ─────────────────────────────────────────────────────
        if (node instanceof MultiANewArrayInsnNode ma) {
            List<String> dims = new ArrayList<>();
            for (int i = 0; i < ma.dims; i++) dims.add(0, stackPop(stack, "d" + i));
            String tp = "t" + (++tempCtr[0]);
            stack.push(tp);
            String desc = ma.desc.replace('/', '.');
            return desc + " " + tp + " = newmultiarray " + desc + dims;
        }

        return null; // unknown or unhandled opcode — skip
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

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

    /** Returns the result type of an arithmetic opcode using EXPLICIT opcode comparison. */
    static String typeForOp(int op) {
        switch (op) {
            case Opcodes.LADD: case Opcodes.LSUB: case Opcodes.LMUL: case Opcodes.LDIV:
            case Opcodes.LREM: case Opcodes.LNEG: return "long";
            case Opcodes.FADD: case Opcodes.FSUB: case Opcodes.FMUL: case Opcodes.FDIV:
            case Opcodes.FREM: case Opcodes.FNEG: return "float";
            case Opcodes.DADD: case Opcodes.DSUB: case Opcodes.DMUL: case Opcodes.DDIV:
            case Opcodes.DREM: case Opcodes.DNEG: return "double";
            default: return "int";
        }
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

    /** Element type string for array load opcodes. */
    static String arrayElemType(int op) {
        switch (op) {
            case Opcodes.LALOAD: return "long";
            case Opcodes.FALOAD: return "float";
            case Opcodes.DALOAD: return "double";
            case Opcodes.BALOAD: return "byte";
            case Opcodes.CALOAD: return "char";
            case Opcodes.SALOAD: return "short";
            case Opcodes.AALOAD: return "Object";
            default:             return "int";  // IALOAD
        }
    }

    /**
     * Maps NEWARRAY operand type code → element type name.
     * Operand codes are defined in Opcodes: T_BOOLEAN=4, T_CHAR=5, T_FLOAT=6,
     * T_DOUBLE=7, T_BYTE=8, T_SHORT=9, T_INT=10, T_LONG=11.
     */
    static String newArrayType(int typeCode) {
        switch (typeCode) {
            case 4:  return "boolean";
            case 5:  return "char";
            case 6:  return "float";
            case 7:  return "double";
            case 8:  return "byte";
            case 9:  return "short";
            case 10: return "int";
            case 11: return "long";
            default: return "?";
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
