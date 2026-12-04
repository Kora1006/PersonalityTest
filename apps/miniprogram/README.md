# 微信登录联调与发布

## 登录体验

「我的」页不再区分登录和注册，也不收集邮箱、手机号或密码。进入页面后：

1. 有本地 token：通过 `/api/auth/get-session` 验证本系统登录态，而不是用 `wx.checkSession` 替代。
2. 无登录态或已过期：展示单个「同意协议并微信登录」按钮和可阅读的协议链接。
3. 用户主动点击后，调用微信隐私确认；拒绝不发起后端请求，仍可继续测评。
4. 先调用轻量根路径 `/` 确认服务已就绪，再获取一次性微信 code 并提交登录。
5. 后端按 openid 查找账号：存在则登录，不存在则创建。不要求用户选择注册。

网络异常时保留已有 token 和本地记录，展示重试入口，不把超时当成账号不存在。已有邮箱账号不会自动与新微信账号合并；现有有效登录态继续保留。

## 超时处理

目标环境：`prod-d1gj2nkrx05fb1c16`，服务：`disc-server`。后端 API 均通过 `callContainer`，图片等外部资源仍需各自下载域名配置。

- 云托管请求保持 15 秒 SDK 超时，额外增加 Promise 截止时间，避免开发者工具未结束回调导致界面一直转圈。
- 只有健康检查 GET 最多请求两次，以应对从 0 实例启动；登录 POST 不自动重放。
- 获取微信 code 使用独立的 10 秒超时，页面分阶段显示进度和错误。
- 后端微信身份交换设置 8 秒超时；缺失 AppID/Secret 明确返回配置错误，不再假登录。
- 后端复用单个数据库连接池，并限制连接建立时间为 5 秒。
- 控制台记录请求路径、耗时和错误类型，不记录 code、密码或登录 token。

`Error: timeout` 本身不足以确定根因。需要用页面显示的失败阶段与云托管对应时间运行日志交叉核对。若服务根路径多次超时，请检查实例启动、云托管环境关联和平台可用性。

## 验证与部署

```sh
npm run test:auth
npm run check-types --workspace=miniprogram
npm run build:weapp --workspace=miniprogram
npm run build --workspace=server
```

本次包含后端改动：先将新后端部署至 `disc-server`，确认 `WECHAT_APP_ID` 与小程序 AppID 一致且 `WECHAT_APP_SECRET` 正确，再通过微信开发者工具加载本目录并真机预览。请保持合法域名校验开启。

测试新用户、已有账号、拒绝隐私、登录过期、网络超时、退出登录及历史同步。仅在这些验证完成后上传小程序审核发布。构建不会自动部署或更新线上。

控制台如需设置最小实例数为 1，可以减少冷启动，但会增加持续资源费用；本次没有修改运行规格。

## 公开参考

- 微信官方示例：https://github.com/wechat-miniprogram/miniprogram-demo
- 微信隐私授权 API：https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/PrivacyAuthorize.html
- 云托管调用：https://docs.cloudbase.net/run/quick-start/introduce
- 冷启动与扩缩容：https://docs.cloudbase.net/run/deploy/configuring/autoscaling/about-instance-autoscaling

### 微信登录提示“暂时无法连接微信登录服务”

该提示表示后端已读取到非空的 AppID / AppSecret，但请求微信 `jscode2session` 时发生网络异常，尚不能判断凭证是否正确，也不能据此认定是小程序合法域名问题。

1. 将包含网络诊断的后端版本发布至 `disc-server`，不需要重新上传小程序。
2. 手机重新点击微信登录，记录时间。
3. 云托管 `disc-server` → **运行日志**，按时间查找 `miniprogram-login failed`，查看 `stage: 'wechat'` 和 `networkCodes`。日志仅记录允许的网络错误码，不记录请求 URL、AppSecret 或登录 code。
4. `ENOTFOUND` / `EAI_AGAIN` 指向域名解析；`ECONNREFUSED` / `ENETUNREACH` / `UND_ERR_CONNECT_TIMEOUT` 指向连接或出口；证书相关错误码指向 TLS 信任链。需结合实际日志检查云端配置，不要凭通用提示重置密钥、关闭证书校验或改用明文传递密钥。

本地替身测试不能代替云端连通性验证；只有在真实手机登录成功后，才可确认线上故障解决。

### 云端返回 `DEPTH_ZERO_SELF_SIGNED_CERT`

2026-12-04 的线上日志确认：`stage: 'wechat'`、`networkCodes: ['DEPTH_ZERO_SELF_SIGNED_CERT']`，说明连接在 TLS 证书校验阶段失败，还没有校验 AppID / AppSecret 是否正确。

后端两个 Dockerfile 的最终运行镜像现已安装 `ca-certificates`，并在 Node 进程启动前设置：

```dockerfile
ENV NODE_EXTRA_CA_CERTS=/app/cert/certificate.crt
```

这里使用微信云托管开放接口服务在容器中生成的证书路径。保留默认公共根证书、证书有效期和主机名校验；不使用 `NODE_TLS_REJECT_UNAUTHORIZED=0`、`rejectUnauthorized: false` 或 HTTP 降级。该路径的证书由云托管提供，不应自行生成、从报错连接下载或提交到仓库。

云托管发布时必须从最新 `master` **重新构建镜像**，仅重启旧镜像不会包含 Dockerfile 修复。确认使用根目录 `Dockerfile` 或 `apps/server/Dockerfile`，并保留已有数据库、认证、微信环境变量。若控制台已设置 `NODE_EXTRA_CA_CERTS`，它会覆盖镜像默认值，需确认指向上述平台证书路径；不要清空其他变量。

发布后手机重新登录；如仍有证书错误，检查启动日志是否出现 `Ignoring extra certs`（文件缺失/不可读/格式异常），确认实际实例存在平台提供的证书。若变为其他错误，则按新日志继续排查，不代表 TLS 修复已经完成了账号创建、会话或所有云调用验证。

本地没有运行中的 Docker daemon，未完成镜像构建与真实云托管验证；本地 TLS 验证只验证额外 CA 的信任行为。

参考：[微信官方云托管 Node 模板的证书安装](https://github.com/WeixinCloud/wxcloudrun-express/blob/main/Dockerfile)、[Node.js 20 的 NODE_EXTRA_CA_CERTS 说明](https://nodejs.org/download/release/latest-v20.x/docs/api/cli.html#node_extra_ca_certsfile)。
