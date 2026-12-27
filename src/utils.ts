export async function runPool<T>(items: T[], limit: number, fn: (t: T) => Promise<void>) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) { await fn(items[next++]); }
    }));
}
