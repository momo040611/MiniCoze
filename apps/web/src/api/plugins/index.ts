// 插件模块 API 入口。
// 真实实现在同级的 `../plugins`（plugins.ts 文件），此处统一再导出，
// 避免有人按目录路径 import 时拿到空模块（TS 解析文件时优先于目录）。
export * from '../plugins';
