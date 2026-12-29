'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { nativeImage, shell, dialog, app, clipboard } = require('electron');
const { openCollector, hasCollector, closeCollectors } = require('./collector-window');
const { Studio } = require('./store');
const { importWord } = require('./word');
const { Publisher } = require('./service');
const { deliverArticle } = require('./baijiahao');
const { isAccount } = require('./plan');

function createStudio({ directory, profiles, sessionFor, changed, parent }) {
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
    collect: async id => {
      const profile = profiles().find(p => p.id === id && isAccount(p));
      if (!profile) throw new Error('请先创建并登录百家号环境。');
      const session = await sessionFor(id);
      if (!parent.isDestroyed()) openCollector(parent,session,profile);
    },
    report: id => store.report(id),
    copyReport: id => clipboard.writeText(JSON.stringify(store.report(id),null,2)),
    exportReport: async id => {
      const report = store.report(id);
      const result = await dialog.showSaveDialog(parent, {
        title:'导出百家号任务诊断报告',
        defaultPath:path.join(app.getPath('downloads'),'qiye-baijiahao-task-' + Date.now() + '.json'),
        filters:[{name:'JSON 报告',extensions:['json']}]
      });
      if (result.canceled || !result.filePath) return false;
      await fs.promises.writeFile(result.filePath,JSON.stringify(report,null,2),{encoding:'utf8',mode:0o600});
      return true;
    },
    accounts: () => {
      const required=store.requiredCovers();
      return profiles().filter(isAccount).map(({ id, name, notes }) => ({ id,name,notes,requiresCover:required.has(id) }));
    },
    read: id => store.read(id),
    word: importWord,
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
    calendar: query => store.calendar(query),
    reservations: () => store.reservations(),
    coverPlan: input => store.coverPlan(input),
    control: input => publisher.control(input)
  };

  return {
    request(command, args) {
      if (typeof command !== 'string' || !Object.hasOwn(commands, command)) throw new Error('不支持该操作。');
      if (publisher.fault && ['confirm', 'control'].includes(command)) throw new Error(publisher.fault);
      return commands[command](args);
    },
    hasCollector,
    inUse: id => store.inUse(id),
    async close() {
      closeCollectors();
      await publisher.stop();
      store.close();
    }
  };
}
module.exports = { createStudio };
