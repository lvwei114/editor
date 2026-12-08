export default {
  decompress(): never {
    throw new Error("不支持 LZO 压缩的词典；请选择 zlib 压缩的 MDict 2.0 文件");
  },
};
