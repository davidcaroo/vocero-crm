/**
 * Hook de arranque de Next. El trabajo real vive en instrumentation-node.ts
 * (import dinámico condicionado al runtime para que el bundler edge no
 * intente resolver dependencias de Node como `postgres`).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { checkMediaDir, cleanupOrphanRuns } = await import(
      "./instrumentation-node"
    );
    await checkMediaDir();
    await cleanupOrphanRuns();
    // 901: gasto publicitario cada 6 h (no-op sin ATRIBUCION ni cuenta puesta).
    const { startAdSpendScheduler } = await import("./server/attribution/ad-spend");
    startAdSpendScheduler();
    // 904: borra audios de llamadas de más de 90 días (no-op sin LLAMADAS_GRABACION).
    const { startRecordingScheduler } = await import("./server/calls/recording");
    startRecordingScheduler();
  }
}
