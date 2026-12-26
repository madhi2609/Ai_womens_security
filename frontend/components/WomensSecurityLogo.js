import { Image } from "react-native";

const logo = require("../assets/images/womens-security-logo.png.jpeg");

export default function WomensSecurityLogo({ style }) {
  return (
    <Image
      accessibilityLabel="AI Women's Security — Stay safe, stay empowered"
      resizeMode="contain"
      source={logo}
      style={style}
    />
  );
}
