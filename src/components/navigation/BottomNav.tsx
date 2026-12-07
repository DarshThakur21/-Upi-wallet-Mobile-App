import { styles } from './BottomNav.styles';
import { useTheme } from '../../theme/ThemeProvider';
import { Text } from '../Text';
import { Image, Pressable, View } from 'react-native';
import { useState } from 'react';
import { router, usePathname } from 'expo-router';
import { api } from '../../services/accountApi';
import { useSession } from '../../auth/session';

export function BottomNav() {
  const { colors } = useTheme();
  const path = usePathname();
  const session = useSession();
  const { data: profile } = api.useProfileQuery(undefined, { skip: !session });
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const photo = profile?.profilePictureUrl?.trim();
  const name = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || session?.user.name || session?.user.username || 'User';
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  const items = [
    { label: 'Wallet', icon: '⌂', route: '/wallets' },
    { label: 'Activity', icon: '≡', route: '/activity' },
    { label: 'Transfer', icon: '+', route: '/payment' },
    { label: 'Inbox', icon: '○', route: '/inbox' },
    { label: 'Profile', icon: '●', route: '/profile' },
  ] as const;
  return <View style={styles.bar(colors)}>
    {items.map(item => <Pressable key={item.route} accessibilityRole="button" accessibilityLabel={item.label}
      accessibilityState={{ selected: path === item.route }} onPress={() => router.navigate(item.route)}
      style={styles.item}>
      <View style={styles.iconContainer(colors, item)}>
        {item.route === '/profile' ? <View style={styles.avatarFrame(colors, path === item.route)}>
          {photo && photo !== failedPhoto
            ? <Image source={{ uri: photo }} style={styles.avatar} onError={() => setFailedPhoto(photo)} />
            : <Text style={styles.initials(colors)}>{initials}</Text>}
        </View> : <Text style={styles.icon(colors, item)}>{item.icon}</Text>}
      </View>
      <Text style={styles.label(colors, item, path)}>{item.label}</Text>
    </Pressable>)}
  </View>;
}
