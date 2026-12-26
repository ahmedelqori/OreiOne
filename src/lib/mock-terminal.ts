// A pretend shell for the browser preview: it echoes what's typed and knows two commands.

const [GREEN, BLUE, DIM, OFF] = ['\x1b[32m', '\x1b[34m', '\x1b[2m', '\x1b[0m'];
const shells = new Map<number, (data: string) => void>();
let last = 0;

export const mockTerminal = {
  open(target: string | null, cwd: string | null, say: (b: Uint8Array) => void): number {
    const id = ++last;
    const print = (s: string) => say(new TextEncoder().encode(s));
    const prompt = () => print(`\r${GREEN}alex${OFF} ${BLUE}${cwd?.split('/').pop() ?? '~'}${OFF} % ${line}`);
    let line = '';
    const run = (cmd: string) => {
      if (cmd === 'exit') return say(new Uint8Array());
      if (cmd.startsWith('sf org display')) print(`${DIM} KEY       VALUE${OFF}\r\n Org       ${target ?? 'none'}\r\n Status    ${GREEN}Connected${OFF}\r\n`);
      else if (cmd === 'git status') print(`On branch main\r\nChanges not staged for commit:\r\n\t\x1b[31mmodified:   force-app/main/default/classes/OrderService.cls${OFF}\r\n`);
      else if (cmd) print(`zsh: command not found: ${cmd.split(' ')[0]}\r\n`);
      prompt();
    };
    shells.set(id, (data) => {
      for (const c of data) {
        if (c === '\r') {
          const cmd = line.trim();
          line = '';
          print('\r\n');
          run(cmd);
        } else if (c === '\x7f') {
          if (line) print('\b \b');
          line = line.slice(0, -1);
        } else if (c >= ' ') {
          line += c;
          print(c);
        }
      }
    });
    setTimeout(prompt, 200);
    return id;
  },
  write: (id: number, data: string) => shells.get(id)?.(data),
  close: (id: number) => shells.delete(id),
};
