import '@testing-library/jest-dom/vitest';

// jsdom's window is 1024 px wide, which is a tablet to the app; the phone tests mean a phone. Tablet tests set their own width.
Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
