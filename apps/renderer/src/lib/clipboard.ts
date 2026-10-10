import { toast } from '../ui/Toast';

/** Writes text to the clipboard and confirms with a short toast; a refused write says so instead. */
export async function copyText(text: string, what: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast({ title: `${what} copied`, tone: 'success' });
    return true;
  } catch (e) {
    toast({ title: `Couldn't copy ${what.toLowerCase()}`, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    return false;
  }
}
