import {hashPassword} from '../../backend/auth.js';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
writeFileSync(process.env.CYARA_TEST_ADMIN_SEED,JSON.stringify({id:randomUUID(),passwordHash:await hashPassword(process.env.CYARA_ADMIN_PASSWORD)}));
