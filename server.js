require('dotenv').config();
const express = require('express');
const session = require('express-session');
const passport = require('passport');
const DiscordStrategy = require('passport-discord').Strategy;
const path = require('path');
const axios = require('axios');
const fs = require('fs');
const { givePassRole } = require('./bot');
const FileStore = require('session-file-store')(session);

const app = express();

// --- ЗАГРУЗКА ДАННЫХ ИЗ JSON ---
function loadData() {
    try {
        return JSON.parse(fs.readFileSync('./data.json', 'utf-8'));
    } catch (e) {
        return { servers: [], rules: [], staff: [], settings: { passPrice: 199 } };
    }
}

function saveData(data) {
    fs.writeFileSync('./data.json', JSON.stringify(data, null, 2), 'utf-8');
}

let appData = loadData();

// --- НАСТРОЙКИ ---
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
    store: new FileStore({ path: './sessions', ttl: 86400 * 7, retries: 0, logFn: function(){} }),
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 24 * 7 }
}));

app.use(passport.initialize());
app.use(passport.session());

passport.use(new DiscordStrategy({
    clientID: process.env.DISCORD_CLIENT_ID,
    clientSecret: process.env.DISCORD_CLIENT_SECRET,
    callbackURL: process.env.DISCORD_REDIRECT_URI,
    scope: ['identify'] 
}, (accessToken, refreshToken, profile, done) => done(null, profile)));

passport.serializeUser((user, done) => done(null, user));
passport.deserializeUser((obj, done) => done(null, obj));

// --- БАЗА ПОКУПОК ---
let purchases = []; 

// 👇 Вставь свой Discord ID 👇
const ADMIN_IDS = ['658164235880235039'];

function isAdmin(req) {
    return req.user && ADMIN_IDS.includes(req.user.id);
}

// Middleware для защиты админских роутов
function requireAdmin(req, res, next) {
    if (!req.user) return res.status(401).send("❌ Сначала войди через Discord!");
    if (!isAdmin(req)) return res.status(403).send("⛔ Доступ запрещен!");
    next();
}

// --- ОБЫЧНЫЕ СТРАНИЦЫ ---
app.get('/', (req, res) => res.render('index', { user: req.user, page: 'home', isAdmin: isAdmin(req), data: appData }));
app.get('/servers', (req, res) => res.render('servers', { user: req.user, page: 'servers', isAdmin: isAdmin(req), data: appData }));
app.get('/pass', (req, res) => res.render('pass', { user: req.user, page: 'pass', isAdmin: isAdmin(req), data: appData }));
app.get('/rules', (req, res) => res.render('rules', { user: req.user, page: 'rules', isAdmin: isAdmin(req), data: appData }));
app.get('/staff', (req, res) => res.render('staff', { user: req.user, page: 'staff', isAdmin: isAdmin(req), data: appData }));

// АДМИН ПАНЕЛЬ
app.get('/admin', requireAdmin, (req, res) => {
    res.render('admin', { 
        user: req.user, 
        purchases: purchases, 
        isAdmin: true,
        data: appData,
        req: req,  // 👈 ДОБАВЬ ЭТУ СТРОКУ — передаём req в шаблон
        stats: {
            totalPurchases: purchases.length,
            paidPurchases: purchases.filter(p => p.status === '✅ Оплачено').length,
            totalIncome: purchases.filter(p => p.status === '✅ Оплачено').length * appData.settings.passPrice
        }
    });
});

// --- API ДЛЯ АДМИНКИ ---

// Обновление настроек
app.post('/admin/settings', requireAdmin, (req, res) => {
    appData.settings = { ...appData.settings, ...req.body };
    saveData(appData);
    res.redirect('/admin');
});

// Добавление правила
app.post('/admin/rules/add', requireAdmin, (req, res) => {
    const newId = appData.rules.length > 0 ? Math.max(...appData.rules.map(r => r.id)) + 1 : 1;
    appData.rules.push({ id: newId, title: req.body.title, text: req.body.text });
    saveData(appData);
    res.redirect('/admin');
});

// Удаление правила
app.post('/admin/rules/delete/:id', requireAdmin, (req, res) => {
    appData.rules = appData.rules.filter(r => r.id != req.params.id);
    saveData(appData);
    res.redirect('/admin');
});

// Добавление члена команды
app.post('/admin/staff/add', requireAdmin, (req, res) => {
    const newId = appData.staff.length > 0 ? Math.max(...appData.staff.map(s => s.id)) + 1 : 1;
    appData.staff.push({ id: newId, ...req.body });
    saveData(appData);
    res.redirect('/admin');
});

// Удаление члена команды
app.post('/admin/staff/delete/:id', requireAdmin, (req, res) => {
    appData.staff = appData.staff.filter(s => s.id != req.params.id);
    saveData(appData);
    res.redirect('/admin');
});

// Обновление сервера
app.post('/admin/servers/update/:id', requireAdmin, (req, res) => {
    const server = appData.servers.find(s => s.id === req.params.id);
    if (server) {
        Object.assign(server, req.body);
        saveData(appData);
    }
    res.redirect('/admin');
});

// Ручная выдача роли
app.post('/admin/give-role', requireAdmin, async (req, res) => {
    const { discordId } = req.body;
    try {
        await givePassRole(discordId);
        res.redirect('/admin?success=role_given');
    } catch (e) {
        res.redirect('/admin?error=role_failed');
    }
});

// --- АВТОРИЗАЦИЯ ---
app.get('/auth/discord', passport.authenticate('discord'));
app.get('/auth/discord/callback', passport.authenticate('discord', { failureRedirect: '/' }), (req, res) => res.redirect('/'));
app.get('/logout', (req, res) => { req.logout(() => { res.redirect('/'); }); });

// --- ПЛАТЕЖИ ---
app.post('/create-payment', async (req, res) => {
    const { discordId, minecraftNick } = req.body;
    if (!discordId || !minecraftNick) return res.status(400).send("Ошибка данных");

    try {
        const response = await axios.post('https://api.enot.io/invoice/create', {
            shop_id: process.env.ENOT_SHOP_ID,
            amount: appData.settings.passPrice,
            currency: 'RUB',
            order_id: `order_${Date.now()}`,
            custom_fields: { discord_id: discordId, minecraft_nick: minecraftNick },
            fail_url: 'http://localhost:3000/pass',
            success_url: 'http://localhost:3000/success'
        }, {
            headers: { 'Authorization': process.env.ENOT_API_KEY, 'Content-Type': 'application/json' }
        });

        purchases.push({
            date: new Date().toLocaleString(),
            nick: minecraftNick,
            discordId: discordId,
            status: 'Ожидание...'
        });

        res.redirect(response.data.url);
    } catch (error) {
        console.error(error);
        res.send('Ошибка платежной системы');
    }
});

app.post('/api/webhook/enot', async (req, res) => {
    const data = req.body;
    if (data.status === 'success' || data.status === 'paid') {
        const discordId = data.custom_fields?.discord_id;
        if (discordId) {
            await givePassRole(discordId);
            const purchase = purchases.find(p => p.discordId === discordId && p.status === 'Ожидание...');
            if (purchase) purchase.status = '✅ Оплачено';
        }
    }
    res.status(200).send('OK');
});

app.get('/success', (req, res) => {
    res.send('<h1 style="text-align:center; color: #43b581; font-family: Arial; margin-top: 50px;">✅ Оплата прошла успешно!</h1><p style="text-align:center; color: white; font-family: Arial;">Роль будет выдана в течение 1-2 минут.</p><p style="text-align:center;"><a href="/" style="color: #5865F2; font-family: Arial;">На главную</a></p>');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`✅ Сайт запущен: http://localhost:${PORT}`));