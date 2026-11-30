import 'expo-router/entry';
import { registerWidgetTaskHandler } from 'react-native-android-widget';
import { widgetTaskHandler } from './src/widget/task-handler';

// Обработчик виджета рабочего стола Android (работает и когда приложение закрыто).
registerWidgetTaskHandler(widgetTaskHandler);
