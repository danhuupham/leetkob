#include <deque>
#include <iostream>
#include <string>

namespace ds = std;
using Buf = ds::deque<long long>;

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  int q;
  if (!(std::cin >> q)) return 0;
  Buf mins;
  std::string op;
  for (int i = 0; i < q; ++i) {
    std::cin >> op;
    if (op == "PUSH") {
      long long x;
      std::cin >> x;
      long long m = mins.empty() ? x : (x < mins.back() ? x : mins.back());
      mins.push_back(m);
    } else if (op == "POP") {
      if (!mins.empty()) mins.pop_back();
    } else if (op == "MIN") {
      if (mins.empty()) {
        std::cout << "EMPTY\n";
      } else {
        std::cout << mins.back() << '\n';
      }
    }
  }
  return 0;
}
