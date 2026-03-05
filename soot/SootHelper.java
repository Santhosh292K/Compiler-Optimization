import soot.*;
import soot.jimple.*;
import soot.options.Options;
import java.util.*;
import java.io.*;
import java.nio.file.*;

/**
 * SootHelper v2 – Generates Jimple IR for a compiled Java class.
 *
 * Usage:
 *   java -cp soot.jar:. SootHelper <classDir> <className>
 *
 * Stdout: Jimple statements for each concrete method
 * Stderr: diagnostics only
 */
public class SootHelper {

    public static void main(String[] args) throws Exception {
        if (args.length < 2) {
            System.err.println("Usage: SootHelper <classDir> <className>");
            System.exit(1);
        }

        String classDir  = args[0].trim();
        String className = args[1].trim();

        // Suppress Soot's console spam
        G.reset();
        Options opts = Options.v();

        // ── Key settings for JDK 9+ ─────────────────────────────────────────
        opts.set_prepend_classpath(true);
        opts.set_allow_phantom_refs(true);
        opts.set_no_bodies_for_excluded(true);
        opts.set_whole_program(false);
        opts.set_output_format(Options.output_format_none);

        // Build classpath: classDir + JDK/jmods or ct.sym fallback
        String cp = buildClasspath(classDir);
        opts.set_soot_classpath(cp);
        opts.set_process_dir(Collections.singletonList(classDir));

        // Exclude standard library from analysis to speed up
        opts.set_exclude(Arrays.asList(
            "java.", "javax.", "sun.", "com.sun.", "jdk."
        ));
        opts.set_no_bodies_for_excluded(true);

        // ── Load ─────────────────────────────────────────────────────────────
        Scene.v().addBasicClass(className, SootClass.BODIES);
        try {
            Scene.v().loadNecessaryClasses();
        } catch (Exception e) {
            System.err.println("[Soot] loadNecessaryClasses warning: " + e.getMessage());
        }

        SootClass sc = null;
        try {
            sc = Scene.v().getSootClass(className);
        } catch (Exception e) {
            System.err.println("[Soot] getSootClass failed: " + e.getMessage());
        }

        // Fallback: try to load class directly from classDir
        if (sc == null || sc.isPhantom()) {
            System.err.println("[Soot] Class is phantom — trying direct load");
            try {
                sc = Scene.v().forceResolve(className, SootClass.BODIES);
            } catch (Exception e2) {
                System.err.println("[Soot] forceResolve also failed: " + e2.getMessage());
            }
        }

        if (sc == null || sc.isPhantom()) {
            System.err.println("[Soot] Could not load " + className);
            System.exit(2);
        }

        // ── Emit Jimple ───────────────────────────────────────────────────────
        boolean printed = false;
        for (SootMethod m : sc.getMethods()) {
            if (!m.isConcrete()) continue;
            System.out.println("=== " + m.getName() + " : " + m.getDeclaration() + " ===");
            try {
                Body body = m.retrieveActiveBody();
                for (Unit u : body.getUnits()) {
                    System.out.println("  " + u);
                }
            } catch (Exception e) {
                System.out.println("  // body error: " + e.getMessage());
            }
            System.out.println("=== END " + m.getName() + " ===");
            System.out.println();
            printed = true;
        }

        if (!printed) {
            System.out.println("// No concrete methods found for " + className);
        }
    }

    private static String buildClasspath(String classDir) {
        List<String> parts = new ArrayList<>();
        parts.add(classDir);

        // JDK 9+: try to find ct.sym or jmods
        String javaHome = System.getProperty("java.home");

        // Prefer: jmods/java.base.jmod  (for Soot's phantom resolution)
        String jmod = javaHome + "/jmods/java.base.jmod";
        if (new File(jmod).exists()) {
            parts.add(jmod);
        }
        // Fallback: lib/ct.sym (compact stubs)
        String ctSym = javaHome + "/lib/ct.sym";
        if (new File(ctSym).exists()) {
            parts.add(ctSym);
        }
        // Absolute last resort: scan for any jar in javaHome/lib
        File libDir = new File(javaHome + "/lib");
        if (libDir.isDirectory()) {
            for (File f : libDir.listFiles()) {
                if (f.getName().endsWith(".jar")) parts.add(f.getAbsolutePath());
            }
        }

        return String.join(File.pathSeparator, parts);
    }
}
