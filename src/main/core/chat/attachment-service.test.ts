import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ATTACHMENT_MAX_BYTES } from '@shared/chat';
import { AttachmentService, sniffMime } from './attachment-service';

let root: string;
let service: AttachmentService;
const workspaces = { get: () => ({ rootPath: root }) } as never;

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32)]);
const PDF = Buffer.from('%PDF-1.7\n%conteudo');
const b64 = (b: Buffer) => b.toString('base64');
const ws = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-att-'));
  service = new AttachmentService({ workspaces, thumbnail: () => 'data:image/png;base64,AAAA' });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('anexos do chat', () => {
  it('guarda o arquivo em .nexus/anexos do Workspace, com o id no nome, e devolve o caminho certo', async () => {
    const a = await service.save({ workspaceId: ws, name: 'tela.png', mime: 'image/png', data: b64(PNG) });
    expect(a).toMatchObject({ name: 'tela.png', mime: 'image/png', size: PNG.length });
    const file = service.pathOf(ws, a);
    expect(file).toBe(path.join(root, '.nexus', 'anexos', `${a.id}.png`));
    expect(fs.readFileSync(file)).toEqual(PNG);
  });

  it('o tipo sai do conteúdo: programa e imagem falsa são recusados, e o tipo informado não manda', async () => {
    const exe = b64(Buffer.from('MZ programa'));
    const save = (name: string, data: string) => service.save({ workspaceId: ws, name, data });
    await expect(save('x.png', exe)).rejects.toThrow(/Programas/);
    await expect(save('x.txt', exe)).rejects.toThrow(/Programas/);
    await expect(save('r.bat', b64(Buffer.from('del')))).rejects.toThrow(/Programas/);
    await expect(save('f.jpg', b64(Buffer.from('texto')))).rejects.toThrow(/não é uma imagem/);
    expect(
      await service.save({ workspaceId: ws, name: 'x.pdf', mime: 'application/pdf', data: b64(PNG) }),
    ).toMatchObject({
      mime: 'image/png',
    });
    await expect(service.save({ workspaceId: ws, name: 'x.png', mime: 'image/png', data: '' })).rejects.toThrow(
      /vazio/,
    );
  });

  it('qualquer arquivo é aceito, com a extensão original (ou .bin)', async () => {
    const xlsx = await service.save({
      workspaceId: ws,
      name: 'Planilha.XLSX',
      mime: '',
      data: b64(Buffer.from('PK\x03\x04')),
    });
    expect(xlsx).toMatchObject({ name: 'Planilha.XLSX', mime: 'application/octet-stream', ext: '.xlsx' });
    expect(service.pathOf(ws, xlsx)).toBe(path.join(root, '.nexus', 'anexos', `${xlsx.id}.xlsx`));
    const odd = await service.save({ workspaceId: ws, name: 'sem extensao', data: b64(Buffer.from('oi')) });
    expect(odd.ext).toBeUndefined();
    expect(service.pathOf(ws, odd).endsWith('.bin')).toBe(true);
    expect(() => service.pathOf(ws, { ...xlsx, ext: '/x/y' })).toThrow(/inválido/);
  });

  it('foto DNG ou HEIC vira JPEG; se o Windows não abrir, vai como arquivo comum', async () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
    const calls: string[] = [];
    const converting = new AttachmentService({
      workspaces,
      convertToJpeg: async (input, output) => {
        calls.push(path.extname(input));
        if (input.endsWith('.heic')) throw new Error('sem decodificador');
        fs.writeFileSync(output, JPEG);
      },
    });
    const dng = await converting.save({
      workspaceId: ws,
      name: 'IMG_0001.DNG',
      mime: 'image/x-adobe-dng',
      data: b64(Buffer.from('II*raw')),
    });
    expect(dng).toMatchObject({ name: 'IMG_0001.jpg', mime: 'image/jpeg', size: JPEG.length });
    expect(fs.readFileSync(converting.pathOf(ws, dng))).toEqual(JPEG);
    const heic = await converting.save({ workspaceId: ws, name: 'a.heic', data: b64(Buffer.from('ftypheic')) });
    expect(heic).toMatchObject({ name: 'a.heic', mime: 'application/octet-stream', ext: '.heic' });
    expect(calls).toEqual(['.dng', '.heic']);
    expect(fs.readdirSync(path.join(root, '.nexus', 'anexos'))).toHaveLength(2);
  });

  it('recusa arquivo acima do limite de tamanho', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(ATTACHMENT_MAX_BYTES)]);
    await expect(
      service.save({ workspaceId: ws, name: 'g.pdf', mime: 'application/pdf', data: b64(big) }),
    ).rejects.toThrow(/limite/);
  });

  it('o nome mostrado não carrega pastas nem caracteres de controle', async () => {
    const a = await service.save({
      workspaceId: ws,
      name: '..\\..\\Windows\\a\nb.pdf',
      mime: 'application/pdf',
      data: b64(PDF),
    });
    expect(a.name).toBe('ab.pdf');
    expect(service.pathOf(ws, a).startsWith(path.join(root, '.nexus', 'anexos'))).toBe(true);
  });

  it('só devolve caminho de anexo guardado: id forjado ou arquivo que sumiu falham', async () => {
    const a = await service.save({ workspaceId: ws, name: 'a.pdf', mime: 'application/pdf', data: b64(PDF) });
    expect(() => service.pathOf(ws, { ...a, id: '..\\..\\segredo' })).toThrow(/inválido/);
    expect(() => service.pathOf(ws, { ...a, id: '22222222-2222-4222-8222-222222222222' })).toThrow(
      /não foi encontrado/,
    );
    // O mesmo id com outro tipo aponta para outro arquivo, que não existe.
    expect(() => service.pathOf(ws, { ...a, mime: 'image/png' })).toThrow(/não foi encontrado/);
  });

  it('miniatura só para imagem; PDF e arquivo ausente voltam null', async () => {
    const img = await service.save({ workspaceId: ws, name: 'a.png', mime: 'image/png', data: b64(PNG) });
    const pdf = await service.save({ workspaceId: ws, name: 'a.pdf', mime: 'application/pdf', data: b64(PDF) });
    expect(service.thumbnail(ws, img)).toMatch(/^data:image\/png/);
    expect(service.thumbnail(ws, pdf)).toBeNull();
    fs.rmSync(service.pathOf(ws, img));
    expect(service.thumbnail(ws, img)).toBeNull();
  });

  it('reconhece os tipos pelos primeiros bytes', async () => {
    expect(sniffMime(PNG)).toBe('image/png');
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMime(Buffer.from('GIF89a....'))).toBe('image/gif');
    expect(sniffMime(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffMime(PDF)).toBe('application/pdf');
    expect(sniffMime(Buffer.from('texto'))).toBeNull();
  });
});
