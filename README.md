# Compiler Optimization Techniques Visualizer

A web-based tool to visualize and compare various compiler optimization techniques for C and Java.

## Features
- **TAC Generation**: Converts C (via custom parser) and Java (via Soot/Jimple) to Three-Address Code.
- **16 Optimizers**: Includes scalar, loop, and procedural optimizations.
- **Assembly/Bytecode Generation**: Generates x86 assembly (GCC) and JVM bytecode (javac/javap).
- **Interactive UI**: Visualize changes at each step of the optimization pipeline.

## Prerequisites
- **Node.js**: v14+ recommended.
- **Java JDK**: For Java TAC generation and bytecode compilation.
- **GCC**: For C assembly generation.
- **Python 3**: For running automated tests.

## Setup
1. Clone the repository.
2. Install Node.js dependencies:
   ```bash
   npm install
   ```

## Execution
1. Start the server:
   ```bash
   npm start
   ```
2. Open your browser and navigate to `http://localhost:3000`.

## Testing
To verify all 16 optimizers across C and Java, run the automated test suite:
1. Ensure the server is running.
2. Run the Python test script:
   ```bash
   python3 test_all.py
   ```

## Project Structure
- `server.js`: Express backend handling TAC generation and optimization logic.
- `public/`: Frontend assets.
- `soot/`: Java helper classes and libraries (ASM, Soot) for Jimple IR generation.
- `test_all.py`: Comprehensive test suite for the optimization pipeline.
