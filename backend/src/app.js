import express from 'express';
import cors from 'cors';
import session from 'express-session';
import { initializePassport } from './passport/index.js';
import routes from './routes/index.js';
import internalRoutes from './routes/internalRoutes.js';
import { RedisStore } from 'connect-redis';
import { sessionRedis } from './config/session-redis.js';
import { GRAFANA_PATH, grafanaProxy } from './middleware/grafanaProxy.js';
import grafanaWebhookRoutes from './routes/grafanaWebhookRoutes.js';

export const createApp = () => {
  const app = express();
  const isProduction = process.env.NODE_ENV === 'production';

  // nginx 리버스 프록시 뒤에서 돌 때, req.secure/X-Forwarded-* 헤더를 신뢰해야
  // 세션 쿠키의 secure 옵션이 제대로 동작한다.
  if (isProduction) {
    app.set('trust proxy', 1);
  }

  // Middleware
  app.use(cors({
    origin: process.env.FRONTEND_URL,
    credentials: true,
  }));
  app.use(session({
    store: new RedisStore({
      client: sessionRedis
    }),
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    // 요청마다 쿠키 만료와 Redis TTL을 다시 늘려, 마지막 접속 시점부터 maxAge 동안 로그인을 유지한다.
    rolling: true,
    cookie: {
      // 기본 30일
      maxAge: Number(process.env.SESSION_COOKIE_MAX_AGE) || 30 * 24 * 60 * 60 * 1000,
      secure: isProduction,
      sameSite: 'lax'
    }
  }));
  
  initializePassport(app);

  // Grafana 프록시는 요청 본문을 그대로 넘겨야 하므로 본문 파서(express.json)보다 먼저 둔다.
  // 세션·passport는 본문을 읽지 않으므로 그 뒤에 둬도 로그인 확인은 된다.
  app.use(GRAFANA_PATH, grafanaProxy);

  // base64로 인코딩된 서버 이미지(128x128 PNG)를 받을 수 있도록 기본 100kb보다 넉넉하게 잡음
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Routes
  app.use('/api', routes);
  // Grafana 경보 webhook은 자체 시크릿(GRAFANA_ALERT_WEBHOOK_SECRET)을 쓰므로 /internal 공통 인증보다 먼저 둔다
  app.use('/internal/grafana', grafanaWebhookRoutes);
  app.use('/internal', internalRoutes);
  
  // 헬스 체크
  app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });
  
  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  })

  // 에러 핸들러
  app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ error: 'Internal Server Error' });
  });

  return app;
}