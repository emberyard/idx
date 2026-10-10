// RTL only auto-cleans when vitest globals are on; they are off here, so unmount after each test explicitly.
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => { if (typeof document !== 'undefined') cleanup() })
