## ADDED Requirements

### Requirement: Header has a Tabby Plugins menu
Every page's header SHALL have a Tabby Plugins menu that links to the sites of tabby-tomux, `https://tabby-tomux.dariomarcelino.com/`, tabby-bell-indicator, `https://tabby-bell-indicator.dariomarcelino.com/`, and tabby-browser-picker, `https://tabby-browser-picker.dariomarcelino.com/`. The menu SHALL work without JavaScript. An open menu SHALL stay within the screen at any width from 320 CSS pixels.

#### Scenario: Visitor opens the menu
- **WHEN** a visitor activates "Tabby Plugins" in the header, with the mouse or the keyboard
- **THEN** a list opens with the entries tabby-tomux, tabby-bell-indicator and tabby-browser-picker, in that order, each linking to that plugin's site

#### Scenario: Visitor opens the menu on a phone
- **WHEN** a visitor on a screen 320 CSS pixels wide opens the Tabby Plugins menu
- **THEN** the whole menu is on screen and the page does not scroll sideways
