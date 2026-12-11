// Loaded before every test file (see vitest.config*.ts). main.ts imports this polyfill at runtime; tests need it
// too because class-validator / class-transformer / Nest DI read decorator metadata through it.
import 'reflect-metadata';
