#include <iostream>
#include <string>

struct CachedMinStack {
  struct Node {
    long long val;
    Node* next;
  };

  Node* head = nullptr;
  bool hasMin = false;
  long long cachedMin = 0;

  ~CachedMinStack() {
    while (head != nullptr) {
      Node* tmp = head;
      head = head->next;
      delete tmp;
    }
  }

  void refreshMin() {
    if (head == nullptr) {
      hasMin = false;
      return;
    }
    cachedMin = head->val;
    for (Node* cur = head->next; cur != nullptr; cur = cur->next) {
      if (cur->val < cachedMin) cachedMin = cur->val;
    }
    hasMin = true;
  }

  void push(long long x) {
    head = new Node{x, head};
    if (!hasMin || x < cachedMin) {
      cachedMin = x;
      hasMin = true;
    }
  }

  void pop() {
    if (head == nullptr) return;
    long long removed = head->val;
    Node* tmp = head;
    head = head->next;
    delete tmp;
    if (removed == cachedMin) {
      refreshMin();
    }
  }
};

int main() {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  int q;
  if (!(std::cin >> q)) return 0;
  CachedMinStack st;
  std::string op;
  for (int i = 0; i < q; ++i) {
    std::cin >> op;
    if (op == "PUSH") {
      long long x;
      std::cin >> x;
      st.push(x);
    } else if (op == "POP") {
      st.pop();
    } else if (op == "MIN") {
      if (!st.hasMin) {
        std::cout << "EMPTY\n";
      } else {
        std::cout << st.cachedMin << '\n';
      }
    }
  }
  return 0;
}
