import { describeMediaStoreContract } from '../../test/media-store-contract.ts';
import { memoryMediaStore } from './media-store.memory.ts';

describeMediaStoreContract('memoryMediaStore', memoryMediaStore);
