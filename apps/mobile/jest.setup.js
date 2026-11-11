jest.mock('expo-symbols', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SymbolView: (props) => React.createElement(View, { accessibilityLabel: props.name, style: props.style }),
  };
});

jest.mock('@react-native-menu/menu', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { MenuView: ({ children }) => React.createElement(View, null, children) };
});
