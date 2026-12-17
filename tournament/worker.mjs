import { simulateTournament, simulateMany, MAX_TRIALS } from './engine.mjs';

// Start a separate worker per job. Cancel a job by terminating that worker.
self.addEventListener('message', ({ data }) => {
    const { id, action, config, trials } = data || {};
    try {
        if (action !== 'single' && action !== 'many') throw new Error('不明なシミュレーション方式です。');
        const result = action === 'single' ? simulateTournament(config)
            : simulateMany(config, trials ?? MAX_TRIALS,
                (done, total) => self.postMessage({ id, type: 'progress', done, total }));
        self.postMessage({ id, type: 'result', result });
    } catch (error) {
        self.postMessage({ id, type: 'error', message: error.message });
    }
});
