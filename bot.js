const { Client, GatewayIntentBits } = require('discord.js');

// Создаем клиент бота с необходимыми намерениями
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers // Обязательно для работы с участниками!
    ]
});

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID;
const ROLE_ID = process.env.DISCORD_ROLE_ID;

// Событие запуска бота
client.once('ready', () => {
    console.log(`🤖 Бот ${client.user.tag} успешно запущен и готов выдавать роли!`);
});

// Функция выдачи роли (мы вызовем её из server.js)
async function givePassRole(discordId) {
    try {
        // 1. Находим сервер
        const guild = await client.guilds.fetch(GUILD_ID);
        // 2. Находим участника по его Discord ID
        const member = await guild.members.fetch(discordId);
        
        // 3. Проверяем, есть ли у него уже эта роль
        if (!member.roles.cache.has(ROLE_ID)) {
            // 4. Выдаем роль
            await member.roles.add(ROLE_ID);
            console.log(`✅ Роль успешно выдана пользователю ${member.user.tag} (${discordId})`);
            
            // 5. (Опционально) Отправляем приветственное сообщение в ЛС
            await member.send('🎉 Спасибо за покупку проходки! Добро пожаловать на наш модовый сервер. Приятной игры!');
        } else {
            console.log(`⚠️ У пользователя ${member.user.tag} уже есть эта роль.`);
        }
    } catch (error) {
        console.error(`❌ Ошибка при выдаче роли пользователю ${discordId}:`, error.message);
    }
}

// Запускаем бота
client.login(TOKEN);

// Экспортируем функцию, чтобы server.js мог её использовать
module.exports = { givePassRole };