# Debian / Nginx 部署

使用 Node.js 24、pnpm 11、MySQL 8.4、Nginx 和 systemd。以下路径为部署约定；`project.example.com` 必须替换为解析到服务器的实际域名。前台地址为 `/`，后台入口由服务器配置 `ADMIN_BASE_PATH` 指定，API 仅监听本机 `127.0.0.1:3001`。

视频上传依赖 `ffprobe` 检查实际媒体流，后台优化依赖 `ffmpeg` 生成封面及播放副本。Debian 可执行 `apt-get install --no-install-recommends ffmpeg` 安装，或在环境配置中分别指定 `FFPROBE_PATH`、`FFMPEG_PATH`。运行 API 的服务账号需能够执行这两个程序。

## 目录与账号

```text
/opt/yp666/runtime/              Node.js 24 的 bin、lib 等运行时文件
/opt/yp666/releases/<release>/   每次发布的完整代码、依赖与构建结果
/opt/yp666/current              指向当前 release 的符号链接
/opt/yp666/shared/.env.local     服务器实际配置，权限 0640，root:yp666
/opt/yp666/shared/certs/         数据库公共 CA 证书
/opt/yp666/shared/data/          持久上传内容，yp666:yp666 所有
```

由 root 创建不允许交互登录的服务账号和目录：

```sh
useradd --system --home-dir /opt/yp666 --shell /usr/sbin/nologin yp666
install -d -m 0755 /opt/yp666 /opt/yp666/releases /opt/yp666/shared
install -d -m 0750 -o yp666 -g yp666 /opt/yp666/shared/data
install -d -m 0750 -o root -g yp666 /opt/yp666/shared/certs
```

账号已存在时跳过 `useradd`。下载官方 Linux x64 Node.js 24 二进制，校验 SHA256 后解压到 `/opt/yp666/runtime`；让该目录仅由 root 写入。准备 pnpm 11.5.2，并在构建环境的 `PATH` 中加入 `/opt/yp666/runtime/bin`。

从 `.env.example` 生成 `/opt/yp666/shared/.env.local`，填写真实数据库和管理员信息。配置至少包含以下生产参数：

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3001
APP_ORIGINS=https://project.example.com
TRUST_PROXY=loopback
CAPTCHA_PROVIDER=slider
MYSQL_SSL_CA=certs/mysql-ca.pem
```

为后台生成独立的随机入口，将输出原样填入服务器 `.env.local` 的 `ADMIN_BASE_PATH`。该配置不改变管理员账号、密码或已有会话；不要把实际入口写入公开文档或代码仓库：

```sh
node deploy/render-admin-route.mjs --generate
```

`ADMIN_BASE_PATH` 必须是以 `/` 开头和结尾的单层路径；仅接受英文字母、数字、下划线和连字符，不允许占用 `/api/`、`/assets/`、`/uploads/` 等公共路径。随机入口减少常见路径扫描，管理员 API 仍需要独立登录鉴权。

`slider` 为自托管轻量拼图；需要第三方验证时使用 `turnstile` 并配置实际密钥。不能将开发用的 `local` 模式用于生产。数据库 CA 放入 shared/certs，配置文件设为 `root:yp666`、`0640`，证书目录保证服务账号可读。实际密码不写入 Git、终端命令或 Nginx 配置。

## 构建和发布

在本地已提交的工作区生成仅含 Git 跟踪文件的压缩包：

```sh
git archive --format=tar.gz -o ../yp666-release.tar.gz HEAD
scp ../yp666-release.tar.gz root@your-server:/tmp/yp666-release.tar.gz
```

归档文件应保存在仓库外，避免误加入下一次提交。也可以在服务器克隆仓库并检出所需提交；不要将个人 GitHub Token 放入 URL 或配置文件。

`git archive HEAD` 只包含已提交版本，不包含未提交修改或未跟踪的新文件。发布前应核对压缩包内容与待发布版本一致。若从工作区制作发布包，应按经过核对的源码清单打包，同时包含已修改文件和需要的新文件，不能只打包 `git ls-files` 已跟踪的路径。

聊天配置和后台指南版本需要包含新增的 `packages/shared/src/chat-settings.ts`、`entry-settings.ts`、`typography-settings.ts`，以及 `apps/api/src/upload.interceptor.ts`、`apps/admin/src/upload-limits.ts`、`apps/admin/src/components/UserGuide.vue`。还必须包含 `docs/用户操作指南.md`：后台构建直接读取该文档，缺失会导致构建失败。根目录和各应用的 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、构建配置及 `deploy` 目录应与源码保持同一版本；后台 Markdown 渲染依赖由锁文件安装。

不要把本机 `.env.local`、`.local`、真实证书或密钥、数据库连接笔记、`data` 上传内容、数据库备份、日志、测试报告和浏览器配置打入源码发布包。可以保留无秘密的 `.env.example`。也不要上传 Windows 的 `node_modules` 或本地 `dist` 作为 Linux 服务依赖；在服务器新 release 中安装依赖并重新构建，运行配置、证书和上传目录继续通过下述符号链接复用服务器 `shared` 内容。

服务器上为本次发布创建独立目录并构建。以下命令要求构建工具已进入 `PATH`：

```sh
release_id=$(date -u +%Y%m%dT%H%M%SZ)
release_dir=/opt/yp666/releases/$release_id
install -d -m 0755 "$release_dir"
tar -xzf /tmp/yp666-release.tar.gz -C "$release_dir"
ln -s /opt/yp666/shared/.env.local "$release_dir/.env.local"
ln -s /opt/yp666/shared/data "$release_dir/data"
ln -s /opt/yp666/shared/certs/mysql-ca.pem "$release_dir/certs/mysql-ca.pem"
cd "$release_dir"
pnpm install --frozen-lockfile --prod=false
pnpm --filter @yp666/shared build
pnpm --filter @yp666/api build
pnpm --filter @yp666/web build
pnpm --filter @yp666/admin build
```

后台构建会从环境变量或根目录 `.env.local` 读取 `ADMIN_BASE_PATH`，使动态加载的脚本和样式使用同一个入口。不要再传入固定的 `--base=/admin/`。本地 `vite` 开发服务继续使用根路径，不受正式入口影响。

启用 Nginx 模板前先安装共用安全响应头：`install -m 0644 deploy/security-headers.conf /etc/nginx/snippets/yp666-security-headers.conf`。HTTPS 站点及自定义 `add_header` 的 location 都要包含它，保证 CSP 和 HSTS 不因 Nginx 的继承规则丢失。CSP 允许本站脚本、图片/视频 HTTPS 资源和可选的 Turnstile；禁止插件、非本站表单提交及第三方页面嵌入。不要为任意来源增加脚本权限。

每日加密备份、离机副本和恢复检查见 [备份说明](./deploy/BACKUPS.md)。上传和登录有独立限流及并发上限；多 API 实例部署时仍需共享限流状态。

先验证配置和数据库可连接。已有项目数据库不需要再次初始化，也不要在正式站点上运行会修改内容的端到端测试。新建空数据库时，可按 [数据库说明](./DATABASE.example.md) 初始化。

聊天文字、字号、动态上传上限、后台操作指南及媒体加载优化不改变数据库表结构。设置继续保存在现有 `Site.draft` / `Site.published` 的 JSON 中，媒体显示信息随上传文件保存，旧内容缺少的新字段由应用补充默认值；已有媒体消息和访问明细版本的数据库无需执行迁移、`db:push` 或重置。下面两项历史迁移只适用于尚未升级对应功能的旧数据库，不能因为这次部署而重复执行。

升级到支持媒体消息的版本前，先备份项目数据库和 shared/data，再执行 [媒体消息迁移](./deploy/migrations/20261125-chat-media.sql)。该迁移仅新增消息字段和上传记录表，保留原有账号、设置和聊天数据；不要对已有库运行重置命令。新 release 完成构建和迁移后再切换 current。

升级到访问明细版本前，先备份 `Visit` 表结构和数据，再使用具备项目库 ALTER 权限的账号执行 [访问明细迁移](./deploy/migrations/20261126-visit-details.sql)，每个数据库执行一次。迁移仅新增列，将历史最近访问时间回填为原始首次访问时间，不改动每日去重唯一键和已有计数；历史 IP、设备等无法补采。先完成迁移，再启动新 API。新增字段兼容旧 API，回退代码时保留这些列即可。新建空库使用初始化命令时已包含这些字段。

访问明细使用 API 经可信代理解析的客户端 IP。按照上述 `TRUST_PROXY=loopback` 与 Nginx 模板部署才能记录真实外部地址；本地浏览器经 Vite 代理访问可能显示回环地址。不要直接信任客户端传入的转发头。设备、系统和浏览器根据 User-Agent 推断，IP 不用于合并访客。

Nginx HTTPS 模板设置 `client_max_body_size 202m`，用于接收最高 200 MB 的视频及 multipart 表单开销。应用默认图片上限为 5 MB、视频为 50 MB；后台「页面设置 → 聊天提示与上传」可把图片上限设为 1–20 MB、视频上限设为 1–200 MB，均为整数，每 MB 按 1024 × 1024 字节计算。保存草稿不改变实际限制，发布后访客聊天、客服媒体回复及内容上传统一采用已发布上限，并校验文件实际类型和内容；已上传文件仍可访问。

升级已有站点时，需要同步调整实际生效的 Nginx 配置，不能只更新仓库模板。每个对外提供本项目上传接口的 HTTPS 域名都应允许 `202m`；检查是否存在更低的 `location` 级设置或上游代理限制。保留原有域名、证书和后台入口，执行 `nginx -t` 通过后再重载 Nginx。Nginx 的请求上限用于允许完整请求到达应用，具体文件大小仍由后台已发布设置限制。

### 媒体优化与文件维护

图片上传校验已发布大小限制、实际格式和可解码内容后，按原始字节保存 JPG、PNG、WebP、AVIF 文件，保留格式、分辨率、透明通道及 EXIF 等原有元数据，不压缩、不转换格式，也不生成显示小图。仍限制图片解码像素数，防止异常文件占用过多内存。聊天、内容模块和大图预览均使用原图地址，浏览器按页面容器等比例显示；原图展示不表示强制以 100% 像素尺寸铺满页面。TIFF 不能在常见浏览器中直接展示，因此不再接受该格式。

旧版本已转换为 WebP 或缩小过的图片继续使用当前保存的主文件，并忽略历史显示小图信息。服务器没有保留这些图片上传前的原始字节，升级不能恢复已丢失的细节；需要原图时应重新上传。已有文件和旧小图不会被本次升级删除或覆盖。

视频上传校验成功后先保存原片。后台每个 API 实例同时处理一个视频，生成可选封面和播放副本；队列信息保存在 `shared/data/media-metadata`，重启后会继续处理待办任务。普通 SDR 视频在时长、分辨率及处理预算允许时，使用 H.264 / AAC 和 CRF 20 生成最多 1080p 的播放副本；高码率 H.264 需要有实际体积收益才采用，低码率兼容视频尽量不重压。兼容 MP4 可只移动索引至文件头部以改善起播，此操作不改变音视频画质。HDR / 高位深、不适合转码或处理超时的视频保留原片播放，不能把此功能描述为“所有视频无损压缩”。

前台和后台播放器在用户点击播放前只加载封面缩略图，不设置视频源、不预加载视频，也不自动播放。没有封面的旧视频或外部链接先显示占位区域，仍等待用户点击后才加载。后台完成封面或播放副本不会触发自动播放，也不会打断已经开始的播放。

`ffmpeg` 和 `ffprobe` 均需由服务账号执行；优化进程有线程和超时限制，不在上传请求内等待长时间转码。安装或升级工具后，可用 `ffmpeg -version`、`ffprobe -version` 确认可用，再检查新上传视频是否生成封面。缺少优化工具、磁盘余量不足或优化失败时，原视频仍可使用。

上传原文件、视频播放副本和封面使用不可变名称，浏览器可以长期缓存。不要原地覆盖同名媒体，替换内容应重新上传后更新后台地址。备份与迁移时保留整个 `shared/data`，包括 `uploads` 和 `media-metadata`，不能只复制数据库或主视频文件；元数据指向缺失视频副本时应用会回退原文件。旧媒体及外部链接没有显示信息时仍按原地址提供，不要求重置数据库或批量重新上传。

需要为已有本站上传文件补充图片尺寸信息或视频封面、播放副本时，先构建并部署新 API，然后以该站服务账号运行以下命令。第一条仅列出统计，不改文件或数据库；核对后再执行第二条。`--limit=100` 表示本次最多处理 100 个缺少显示信息的文件，可设置为 1–1000。

```sh
runuser -u yp666 -- env PATH=/opt/yp666/runtime/bin:/usr/bin:/bin \
  node /opt/yp666/current/apps/api/scripts/optimize-media.mjs --limit=100
runuser -u yp666 -- env PATH=/opt/yp666/runtime/bin:/usr/bin:/bin \
  node /opt/yp666/current/apps/api/scripts/optimize-media.mjs --apply --limit=100
```

独立站点应分别使用自己的服务账号和 `/opt/<项目>/current` 路径，继续读取各自数据库、环境配置和上传目录。该脚本只处理数据库中登记的本站 UUID 上传文件：图片补充尺寸信息，不生成小图；视频登记待处理任务，由运行中的 API 每分钟扫描并逐个处理。它不会改写数据库记录、图片文件或原视频，也不会覆盖已有显示信息。重复运行可继续处理剩余文件；已有元数据但视频优化失败、工具缺失或副本不完整的文件不会被该脚本强制重建，应先排查原因再制定修复步骤。

运行时只需读取 release 下的代码和依赖；不要给服务账号代码写权限。Nginx 的 `www-data` 用户需要遍历 release 目录并读取两个 `dist` 目录，shared 配置不必对其开放。

首次安装 systemd 单元：

```sh
install -m 0644 deploy/yp666-api.service /etc/systemd/system/yp666-api.service
systemctl daemon-reload
ln -s "$release_dir" /opt/yp666/current.next
mv -Tf /opt/yp666/current.next /opt/yp666/current
systemctl enable --now yp666-api.service
curl --fail http://127.0.0.1:3001/api/health
```

后续发布在新目录完成安装和构建后，按同样方式原子更新 current 链接，再执行 `systemctl restart yp666-api.service`。`current.next` 是临时链接；若上次发布遗留，应先确认它是本项目的符号链接再清理。保留上一个 release 路径用于回退。

## HTTPS 与 Nginx

先确认域名 A / AAAA 均指向可达地址，防火墙允许 TCP 80 和 443。保留服务器原有站点，仅新增本项目的虚拟主机。首次签发证书时使用 HTTP 模板：

```sh
install -d -m 0755 /var/www/letsencrypt
sed 's/project.example.com/your-domain.example/g' deploy/nginx-http.conf > /etc/nginx/sites-available/yp666
ln -s /etc/nginx/sites-available/yp666 /etc/nginx/sites-enabled/yp666
nginx -t
systemctl reload nginx
certbot certonly --webroot -w /var/www/letsencrypt -d your-domain.example
```

证书签发后切换 HTTPS 模板：

```sh
umask 077
admin_snippet=$(mktemp /tmp/yp666-admin-route.XXXXXX)
node deploy/render-admin-route.mjs > "$admin_snippet"
install -d -m 0755 /etc/nginx/snippets
install -m 0640 -o root -g www-data "$admin_snippet" /etc/nginx/snippets/yp666-admin-route.conf
sed 's/project.example.com/your-domain.example/g' deploy/nginx.conf > /etc/nginx/sites-available/yp666
nginx -t
systemctl reload nginx
```

HTTPS 模板包含上述片段。片段会将 `/admin` 和 `/admin/` 返回 404，不会跳转到新入口或回退到前台 SPA；新入口本身禁止缓存、搜索引擎索引和来源路径外泄。若已有多个本项目域名，每个 HTTPS 虚拟主机都需引用同一个片段。保留服务器已有的域名及证书路径，不要直接覆盖其他站点。

更换已上线入口时，先在独立 release 按新 `ADMIN_BASE_PATH` 完成构建，备份旧片段，再生成新片段；使用 `--previous-path /旧入口/` 可同时屏蔽上一入口。代码和片段应在同次发布中切换，执行 `nginx -t` 并重载后验证新入口和静态资源。如果回退，必须同时恢复旧 release 与旧片段。生成器只渲染配置，不自动更改服务器文件或账号。

确认 certbot 自动续期任务已开启，并配置成功续期后的 `systemctl reload nginx` deploy hook。若 Nginx 前还有可信 CDN，应重新审查真实 IP 和可信代理配置；当前模板只信任本机 Nginx，并覆盖外部传入的 `X-Forwarded-For`。

## 验收和维护

检查以下地址以及浏览器登录、拼图验证、内容读取和消息提交：

```text
https://project.example.com/
https://project.example.com/<ADMIN_BASE_PATH 中的入口>/
https://project.example.com/api/health
```

另确认 `/admin`、`/admin/`、`/admin/index.html` 均返回 404，新入口的 JS / CSS 可正常加载，未登录调用 `/api/admin/visits` 返回 401。路径配置的纯测试使用 `node --test deploy/tests/admin-path.test.mjs`，不连接数据库。

故障排查使用 `systemctl status yp666-api.service`、`journalctl -u yp666-api.service -n 100`、`nginx -t` 及项目 Nginx 错误日志。systemd 提供开机启动和进程异常重启。

回退时将 current 原子切回上一个已验证 release，再重启 API；如果发布涉及数据库结构变更，应使用事先审查的数据库迁移和回退方案。定期备份数据库、shared/data、环境配置和证书，备份需限制访问权限。代码仓库不包含这些实际运行资料。
