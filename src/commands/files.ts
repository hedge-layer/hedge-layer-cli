import type { Command } from "commander";
import { constants } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { json } from "../output.js";
import type { GlobalOptions } from "../types.js";
import { MAX_FILE_BYTES, WorkspaceClient } from "../workspace.js";

async function readUpload(source: string) {
  const handle = await open(source, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error("Choose a regular file up to 25 MB.");
    // Bound reads even if another process appends to the source while it is open.
    const { size } = stat;
    const bytes = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size) throw new Error("File size changed during upload. Try again with a stable file.");
    return bytes.subarray(0, size);
  } finally {
    await handle.close();
  }
}

export function registerFileCommands(program: Command): void {
  const files = program.command("files").description("Read and upload saved workspace files");
  const client = () => new WorkspaceClient(program.opts<GlobalOptions>());

  files.command("list")
    .description("List saved files and storage usage")
    .option("--prefix <prefix>", "Filter by path prefix")
    .action(async ({ prefix }) => json(await client().list(prefix)));

  files.command("read <path>")
    .description("Read a saved text file up to 2 MB as JSON")
    .option("--revision <id>", "Read a retained revision")
    .action(async (path, { revision }) => json(await client().read(path, revision)));

  files.command("download <path> <destination>")
    .description("Download a saved file to a new local file")
    .option("--revision <id>", "Download a retained revision")
    .action(async (path, destination, { revision }) => {
      const { bytes, file } = await client().download(path, revision);
      await writeFile(destination, bytes, { flag: "wx", mode: 0o600 });
      json({ file });
    });

  files.command("upload <source> <path>")
    .description("Upload a local file (requires workspace:write)")
    .option("--expected-revision <id>", "Replace only this revision from hl files list")
    .action(async (source, path, { expectedRevision }) => {
      const bytes = await readUpload(source);
      json(await client().upload(path, bytes, expectedRevision));
    });
}
