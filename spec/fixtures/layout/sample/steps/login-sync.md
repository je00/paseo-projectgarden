---
name: login-sync
title: 登录同步任务
req: shop-login
repos: [app, ops]
difficulty: hard
types: [backend, ops]
hits: [3]
scope: [api/sync/, "ops:sync-timer"]
---

把用户同步任务从应用里挪到运维的定时任务。
