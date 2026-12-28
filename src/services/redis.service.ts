import { Redis } from 'ioredis';
import { logger } from './logger.service.js';

const JOBS_INDEX_KEY = 'jobs:index';
const CANCEL_CHANNEL = 'job:cancel';

export class RedisService {
    private client: Redis;

    constructor() {
        const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
        this.client = new Redis(redisUrl);

        this.client.on('error', (err) => {
            logger.error({ err }, 'Redis connection error');
        });

        this.client.on('connect', () => {
            logger.info('Connected to Redis');
        });
    }

    private async scanKeys(pattern: string): Promise<string[]> {
        const found: string[] = [];
        let cursor = '0';
        do {
            const [nextCursor, keys] = await this.client.scan(
                cursor,
                'MATCH',
                pattern,
                'COUNT',
                100,
            );
            cursor = nextCursor;
            found.push(...keys);
        } while (cursor !== '0');
        return found;
    }

    async setJobStatus(
        jobId: string,
        status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED',
        metadata: Record<string, any> = {},
    ): Promise<void> {
        let existingData: any = {};
        const existingRaw = await this.client.get(`job:${jobId}`);
        if (existingRaw) {
            try {
                existingData = JSON.parse(existingRaw);
            } catch (e) {}
        }

        const data = {
            ...existingData,
            status,
            updatedAt: Date.now(),
            ...metadata,
        };

        if (!data.createdAt) {
            data.createdAt = Date.now();
        }

        await this.client
            .multi()
            .set(`job:${jobId}`, JSON.stringify(data), 'EX', 60 * 60 * 24 * 7)
            .zadd(JOBS_INDEX_KEY, data.createdAt, jobId)
            .exec();
    }

    async deleteJob(jobId: string): Promise<void> {
        await this.client
            .multi()
            .del(`job:${jobId}`)
            .zrem(JOBS_INDEX_KEY, jobId)
            .exec();
    }

    async getJobStatus(jobId: string): Promise<any | null> {
        const data = await this.client.get(`job:${jobId}`);
        if (data) {
            const parsed = JSON.parse(data);
            parsed.id = jobId;
            return parsed;
        }

        // Busca por prefixo usando SCAN (sem bloquear o Redis com KEYS)
        const keys = await this.scanKeys(`job:${jobId}*`);
        if (keys.length > 0) {
            const firstData = await this.client.get(keys[0]);
            if (firstData) {
                const parsed = JSON.parse(firstData);
                parsed.id = keys[0].replace('job:', '');
                return parsed;
            }
        }

        return null;
    }

    async getAllJobs(): Promise<any[]> {
        let ids = await this.client.zrevrange(JOBS_INDEX_KEY, 0, -1);
        let keys = ids.map((id) => `job:${id}`);

        // Fallback para jobs criados antes do índice ZSET
        if (keys.length === 0) {
            keys = await this.scanKeys('job:*');
            if (keys.length === 0) return [];
        }

        const values = await this.client.mget(keys);
        const expiredIds: string[] = [];

        const jobs = values
            .map((val, index) => {
                const id = keys[index].replace('job:', '');
                if (!val) {
                    expiredIds.push(id);
                    return null;
                }
                const parsed = JSON.parse(val);
                parsed.id = id;
                return parsed;
            })
            .filter((val) => val !== null);

        if (expiredIds.length > 0) {
            await this.client.zrem(JOBS_INDEX_KEY, ...expiredIds);
        }

        return jobs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }

    async publishCancellation(jobId: string): Promise<void> {
        await this.client.publish(CANCEL_CHANNEL, jobId);
    }

    async subscribeCancellation(
        onCancel: (jobId: string) => void,
    ): Promise<() => Promise<void>> {
        const subscriber = this.client.duplicate();
        subscriber.on('error', (err) => {
            logger.error({ err }, 'Redis Pub/Sub subscriber error');
        });
        await subscriber.subscribe(CANCEL_CHANNEL);
        subscriber.on('message', (channel, message) => {
            if (channel === CANCEL_CHANNEL && message) {
                onCancel(message);
            }
        });

        return async () => {
            await subscriber.unsubscribe(CANCEL_CHANNEL).catch(() => {});
            await subscriber.quit().catch(() => {});
        };
    }

    async close() {
        await this.client.quit();
    }
}
