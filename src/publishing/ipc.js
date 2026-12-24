'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { nativeImage, shell } = require('electron');
const { Studio } = require('./store');
const { Publisher } = require('./service');
const { deliverArticle } = require('./baijiahao');
const { isAccount } = require('./plan');

function createStudio({ directory, profiles, sessionFor, changed }) {
  const store = new Studio(path.join(directory, 'studio-v2.sqlite'));
  const publisher = new Publisher({
    store, profiles, changed,
    deliver: async (task, operations) => {
      const own = await sessionFor(task.profileId);
      return deliverArticle(own, task, operations);
    }
  });

  const commands = {
    list: () => store.list(),
    accounts: () => profiles().filter(isAccount).map(({ id, name, notes }) => ({ id, name, notes })),
    read: id => store.read(id),
    save: rows => store.save(rows),
    regroup: input => store.regroup(input),
    remove: ids => store.remove(ids),
    reveal: ({ id, index }) => {
      const file = store.read(id).files[index];
      if (!file || !path.isAbsolute(file.path) || !fs.existsSync(file.path)) throw new Error('原文件已移动或删除。');
      shell.showItemInFolder(file.path);
    },
    cover: bytes => {
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > 5 * 1024 * 1024) throw new Error('请使用 5 MB 以内的 JPG 或 PNG 封面。');
      const image = nativeImage.createFromBuffer(Buffer.from(bytes));
      if (image.isEmpty()) throw new Error('无法识别封面文件。');
      const data = image.toJPEG(92);
      if (!data.length || data.length > 5 * 1024 * 1024) throw new Error('请缩小封面后重试。');
      return store.putCover(data);
    },
    thumbnail: id => {
      const image = nativeImage.createFromBuffer(store.getCover(id));
      const { width, height } = image.getSize();
      return image.resize(width > height ? { width: 220 } : { height: 220 }).toDataURL();
    },
    preview: input => publisher.preview(input),
    review: ({ id, mediaId }) => {
      if (!id || publisher.ticket?.id !== id) throw new Error('请重新核对任务。');
      return publisher.ticket.drafts.get(mediaId);
    },
    confirm: id => publisher.confirm(id),
    batches: () => ({ batches: store.batches(), fault: publisher.fault }),
    jobs: query => store.jobs(query),
    control: input => publisher.control(input)
  };

  return {
    request(command, args) {
      if (typeof command !== 'string' || !Object.hasOwn(commands, command)) throw new Error('不支持该操作。');
      if (publisher.fault && ['confirm', 'control'].includes(command)) throw new Error(publisher.fault);
      return commands[command](args);
    },
    inUse: id => store.inUse(id),
    async close() {
      await publisher.stop();
      store.close();
    }
  };
}
module.exports = { createStudio };
