// Vitest setup file for every project (vitest.config.ts): no test reaches the internet (SPEC §3.7).
import { installNetworkBlock } from './network-block';

installNetworkBlock();
